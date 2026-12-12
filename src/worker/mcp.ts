/**
 * Endpoint MCP: lo que un asistente conectado (Claude, ChatGPT…) puede hacer con el contenido.
 * Pasa por las mismas operaciones que el panel (content.ts), así que valida, versiona y deja
 * historial igual que una persona; en el historial queda "vía <asistente>".
 */
import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider'
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server'
import * as z from 'zod'
import config from 'atril-site-config'
import type { Collection, Field, Fields } from '../shared/config.ts'
import { isLocaleMap, isLocalized } from '../shared/i18n.ts'
import { optionValues } from '../shared/validate.ts'
import {
  ContentError,
  collectionOf,
  createEntry,
  listEntries,
  listMedia,
  loadEntry,
  locales,
  publishEntry,
  saveDraft,
  singleEntry,
  toAdminEntry,
  type Actor,
  type Ctx,
} from './content.ts'
import { SCOPE_PUBLISH, type AgentProps } from './oauth.ts'
import type { Env } from './types.ts'

const INSTRUCTIONS = `Este servidor edita el contenido del sitio "${config.site.name}".
Empieza con describe_site para conocer las secciones y sus campos.
Los cambios se guardan como borrador; el sitio solo cambia al publicar.
Publica solo si la persona lo pidió explícitamente. Si no tienes permiso para publicar, dile que lo haga desde el panel.
Escribe en el mismo idioma y tono que el contenido existente.${
  locales
    ? `
El sitio está en varios idiomas (${locales.list.join(', ')}; el principal es ${locales.default}). Los campos con "translated": true guardan un texto por idioma: { "${locales.list.join('": "…", "')}": "…" }.
Si cambias un texto, actualiza también sus traducciones para que digan lo mismo, salvo que la persona pida otra cosa.`
    : ''
}`

// ---------------------------------------------------------------------------
// Descripción del esquema para el asistente
// ---------------------------------------------------------------------------

function describeField(field: Field): Record<string, unknown> {
  const out: Record<string, unknown> = { type: field.type, label: field.label }
  if (locales && isLocalized(field, locales)) out.translated = true
  if (field.required) out.required = true
  if (field.help) out.help = field.help
  switch (field.type) {
    case 'text':
    case 'textarea':
      if (field.max) out.maxLength = field.max
      break
    case 'number':
      if (field.min !== undefined) out.min = field.min
      if (field.max !== undefined) out.max = field.max
      break
    case 'select':
      out.options = optionValues(field)
      break
    case 'richtext':
      out.format = 'HTML simple: p, h2, h3, h4, strong, em, u, s, ul, ol, li, blockquote, a, br'
      break
    case 'date':
      out.format = 'AAAA-MM-DD'
      break
    case 'image':
      out.format = 'Un objeto de list_images, tal cual ({ key, url, width, height }), más "alt": descripción breve de la foto. null si no hay foto.'
      break
    case 'list':
      out.items = describeFields(field.fields)
      if (field.min !== undefined) out.minItems = field.min
      if (field.max !== undefined) out.maxItems = field.max
      break
  }
  return out
}

const describeFields = (fields: Fields) =>
  Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, describeField(f)]))

function describeSite() {
  return {
    site: config.site.name,
    ...(locales ? { languages: locales.list, mainLanguage: locales.default } : {}),
    sections: Object.entries(config.collections as Record<string, Collection>).map(([name, c]) => ({
      collection: name,
      label: c.label,
      ...(c.description ? { description: c.description } : {}),
      kind: c.type === 'single' ? 'página única (una sola entrada)' : `lista de ${c.label.toLowerCase()}`,
      ...(c.type === 'list' ? { titleField: c.titleField } : {}),
      fields: describeFields(c.fields),
    })),
  }
}

// ---------------------------------------------------------------------------
// Herramientas
// ---------------------------------------------------------------------------

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const ok = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] })
const fail = (message: string, extra?: unknown): ToolResult => ({
  content: [{ type: 'text', text: extra ? `${message}\n${JSON.stringify(extra, null, 2)}` : message }],
  isError: true,
})

/** Convierte los errores de contenido en un resultado legible para el asistente. */
async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn())
  } catch (err) {
    if (err instanceof ContentError)
      return fail(err.message, Object.keys(err.extra).length ? err.extra : undefined)
    throw err
  }
}

function buildServer(ctx: Ctx, actor: Actor, scopes: string[]) {
  const db = ctx.env.DB
  const server = new McpServer({ name: 'atril', version: '1.0.0' }, { instructions: INSTRUCTIONS })

  server.registerTool(
    'describe_site',
    {
      title: 'Ver secciones del sitio',
      description: 'Las secciones editables del sitio, sus campos y el formato de cada uno.',
      annotations: { readOnlyHint: true },
    },
    async () => ok({ ...describeSite(), canPublish: scopes.includes(SCOPE_PUBLISH) }),
  )

  server.registerTool(
    'list_entries',
    {
      title: 'Listar entradas',
      description:
        'Las entradas de una sección, con su id y estado (draft = nunca publicada, changed = tiene cambios sin publicar, published = al día).',
      inputSchema: z.object({ collection: z.string().describe('Nombre de la sección, de describe_site') }),
      annotations: { readOnlyHint: true },
    },
    async ({ collection: name }) =>
      run(async () => {
        const collection = collectionOf(name)
        if (!collection) throw new ContentError(`No existe la sección "${name}".`, 404)
        if (collection.type === 'single') {
          const entry = toAdminEntry(await singleEntry(db, name, collection), collection)
          return { items: [{ id: entry.id, title: collection.label, status: entry.status, updatedAt: entry.updatedAt }] }
        }
        const { items } = await listEntries(db, name, collection)
        return { items }
      }),
  )

  server.registerTool(
    'get_entry',
    {
      title: 'Ver una entrada',
      description:
        'El contenido completo de una entrada (el borrador actual) y lo que falta para poder publicarla. En una página única basta con "collection".',
      inputSchema: z.object({
        collection: z.string().optional().describe('Sección; para una página única basta con esto'),
        entry_id: z.string().optional().describe('Id de la entrada, de list_entries'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ collection: name, entry_id }) =>
      run(async () => {
        if (entry_id) {
          const loaded = await loadEntry(db, entry_id)
          if (!loaded) throw new ContentError('No encontramos esta entrada.', 404)
          return toAdminEntry(loaded.row, loaded.collection)
        }
        const collection = name ? collectionOf(name) : undefined
        if (!collection) throw new ContentError('Indica la sección o el id de la entrada.', 400)
        if (collection.type !== 'single')
          throw new ContentError('Esta sección tiene varias entradas: indica entry_id (ver list_entries).', 400)
        return toAdminEntry(await singleEntry(db, name!, collection), collection)
      }),
  )

  server.registerTool(
    'create_entry',
    {
      title: 'Crear una entrada',
      description: 'Crea una entrada nueva como borrador en una sección de tipo lista.',
      inputSchema: z.object({
        collection: z.string(),
        data: z.record(z.string(), z.unknown()).describe('Valores de los campos (ver describe_site)'),
      }),
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ collection, data }) => run(() => createEntry(ctx, actor, collection, data)),
  )

  server.registerTool(
    'save_draft',
    {
      title: 'Guardar cambios en borrador',
      description:
        'Cambia campos de una entrada y lo guarda como borrador (el sitio no cambia hasta publicar). Solo envía los campos que cambian; los demás se conservan. Un campo de lista se reemplaza completo.',
      inputSchema: z.object({
        entry_id: z.string(),
        changes: z.record(z.string(), z.unknown()).describe('Campos a cambiar y su nuevo valor'),
        slug: z.string().optional().describe('Nueva dirección (slug). Solo si la persona lo pide.'),
        locale: z
          .string()
          .optional()
          .describe(
            'Solo si el sitio tiene varios idiomas: el de los textos traducidos que vienen como valor simple (por defecto, el principal). Para cambiar varios idiomas a la vez, envía el campo como { idioma: texto }.',
          ),
      }),
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ entry_id, changes, slug, locale }) =>
      run(async () => {
        if (locale && !locales?.list.includes(locale))
          throw new ContentError(`Idioma "${locale}" no disponible${locales ? `. Usa: ${locales.list.join(', ')}` : ''}.`, 400)
        const loaded = await loadEntry(db, entry_id)
        if (!loaded) throw new ContentError('No encontramos esta entrada.', 404)
        const unknown = Object.keys(changes).filter((k) => !Object.hasOwn(loaded.collection.fields, k))
        if (unknown.length)
          throw new ContentError(`Estos campos no existen en la sección: ${unknown.join(', ')}.`, 400)
        const current = JSON.parse(loaded.row.draft) as Record<string, unknown>
        const data = { ...current }
        for (const [key, value] of Object.entries(changes)) {
          const field = loaded.collection.fields[key]
          if (locales && isLocalized(field, locales)) {
            // Solo cambia el idioma indicado; las otras traducciones se conservan.
            const before = isLocaleMap(current[key], locales) ? current[key] : { [locales.default]: current[key] }
            const patch = isLocaleMap(value, locales) ? value : { [locale ?? locales.default]: value }
            data[key] = { ...before, ...patch }
          } else data[key] = value
        }
        return saveDraft(ctx, actor, entry_id, { data, version: loaded.row.version, slug })
      }),
  )

  server.registerTool(
    'publish',
    {
      title: 'Publicar',
      description:
        'Publica el borrador de una entrada: desde ese momento se ve en el sitio. Úsalo solo si la persona lo pidió.',
      inputSchema: z.object({ entry_id: z.string() }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ entry_id }) => {
      if (!scopes.includes(SCOPE_PUBLISH))
        return fail(
          'No tienes permiso para publicar. El cambio quedó como borrador: la persona puede publicarlo desde el panel, o volver a conectar el asistente marcando "Permitir también publicar".',
        )
      return run(() => publishEntry(ctx, actor, entry_id))
    },
  )

  server.registerTool(
    'list_images',
    {
      title: 'Ver fotos subidas',
      description:
        'Las fotos ya subidas al panel, de la más nueva a la más antigua. Para usar una en un campo de imagen, copia el objeto y agrega "alt". Las fotos nuevas se suben desde el panel.',
      inputSchema: z.object({ limit: z.number().int().min(1).max(200).optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => run(async () => ({ images: await listMedia(db, limit ?? 50) })),
  )

  return server
}

// ---------------------------------------------------------------------------
// Handler protegido por OAuth (ver oauth.ts)
// ---------------------------------------------------------------------------

export const mcpHandler = {
  async fetch(request: Request, env: Env, execution: ExecutionContext): Promise<Response> {
    // El proveedor OAuth deja aquí lo que validó del token.
    const ctx = execution as OAuthResourceContext<AgentProps>
    const props = ctx.props
    const actor: Actor = { userId: props.userId, via: props.clientName }
    const content: Ctx = { env, waitUntil: (p) => ctx.waitUntil(p) }
    const handler = createMcpHandler(() => buildServer(content, actor, ctx.auth.scope), { legacy: 'stateless' })
    return handler.fetch(request, {
      authInfo: {
        token: ctx.auth.token,
        clientId: ctx.auth.clientId ?? '',
        scopes: ctx.auth.scope,
        expiresAt: ctx.auth.expiresAt,
      },
    })
  },
}
