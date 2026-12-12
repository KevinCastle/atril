import { Hono, type Context } from 'hono'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import config from 'atril-site-config'
import extensions from 'atril-site-api'
import { MIN_PASSWORD_LENGTH, hashPassword, verifyPassword } from '../shared/password.ts'
import type { Collection } from '../shared/config.ts'
import { resolveLocale } from '../shared/i18n.ts'
import { slugify } from '../shared/validate.ts'
import {
  endOtherSessions,
  endSession,
  recordFailure,
  requireUser,
  startSession,
  tooManyFailures,
} from './auth.ts'
import {
  ContentError,
  SINGLE_SLUG,
  cleanup,
  collectionOf,
  createEntry,
  id,
  listEntries,
  listMedia,
  loadEntry,
  locales,
  notifySite,
  now,
  publishEntry,
  restoreRevision,
  saveDraft,
  singleEntry,
  statusOf,
  toAdminEntry,
  unpublishEntry,
  type Actor,
  type Ctx,
} from './content.ts'
import { mcpHandler } from './mcp.ts'
import { authorize, oauthProvider } from './oauth.ts'
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'
import type { AppEnv, Env, EntryRow } from './types.ts'

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
}

const ctxOf = (c: Context<AppEnv>): Ctx => ({ env: c.env, waitUntil: (p) => c.executionCtx.waitUntil(p) })
const actorOf = (c: Context<AppEnv>): Actor => ({ userId: c.get('user').id })

export const app = new Hono<AppEnv>()

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
  if (err instanceof ContentError) return c.json({ error: err.message, ...err.extra }, err.status)
  console.error(err)
  return c.json({ error: 'Algo falló de nuestro lado. Intenta de nuevo en un momento.' }, 500)
})

// ===========================================================================
// API pública: lo que lee el sitio
// ===========================================================================

const pub = new Hono<AppEnv>()

pub.use('/content/*', async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? '*').split(',').map((s) => s.trim())
  const origin = c.req.header('Origin') ?? ''
  const allow = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : ''
  if (allow) {
    c.header('Access-Control-Allow-Origin', allow)
    c.header('Access-Control-Allow-Headers', 'Authorization')
    c.header('Vary', 'Origin')
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204)

  if (c.env.READ_TOKEN && c.req.header('Authorization') !== `Bearer ${c.env.READ_TOKEN}`)
    return c.json({ error: 'Token de lectura inválido' }, 401)
  await next()
})

/** Pasa las URLs relativas de /media a absolutas, para que el sitio no dependa del dominio. */
function absolutize(value: unknown, origin: string): unknown {
  if (Array.isArray(value)) return value.map((v) => absolutize(v, origin))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = k === 'url' && typeof v === 'string' && v.startsWith('/media/') ? origin + v : absolutize(v, origin)
    }
    return out
  }
  return value
}

function toPublicEntry(row: EntryRow, collection: Collection, preview: boolean, origin: string, locale: string | null) {
  let data = JSON.parse(preview ? row.draft : (row.published as string))
  // Cada campo traducido llega como valor simple en el idioma pedido (o en el principal, si falta).
  if (locale) data = resolveLocale(collection.fields, data, locale, locales)
  return {
    slug: row.slug,
    ...(locale ? { locale } : {}),
    data: absolutize(data, origin),
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
  }
}

/**
 * Direcciones antiguas de entradas publicadas, para que el sitio arme sus redirecciones 301
 * (por ejemplo, el archivo _redirects de Cloudflare Pages o Netlify).
 */
pub.get('/content/_redirects', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.collection, r.from_slug AS "from", e.slug AS "to" FROM redirects r
     JOIN entries e ON e.id = r.entry_id
     WHERE e.published IS NOT NULL AND e.deleted_at IS NULL
     ORDER BY r.collection, r.from_slug`,
  ).all<{ collection: string; from: string; to: string }>()
  c.header('Cache-Control', 'public, max-age=0, must-revalidate')
  return c.json(results)
})

pub.get('/content/:collection/:slug?', async (c) => {
  const name = c.req.param('collection')
  const collection = collectionOf(name)
  if (!collection) return c.json({ error: `No existe la colección "${name}"` }, 404)

  // Con varios idiomas, ?locale=es elige uno; sin el parámetro se entrega el principal.
  let locale: string | null = null
  if (locales) {
    locale = c.req.query('locale') ?? locales.default
    if (!locales.list.includes(locale))
      return c.json({ error: `Idioma "${locale}" no disponible. Usa: ${locales.list.join(', ')}` }, 400)
  }

  const secret = c.env.PREVIEW_SECRET
  const preview = Boolean(secret) && c.req.query('preview') === secret
  const visible = `AND deleted_at IS NULL ${preview ? '' : 'AND published IS NOT NULL'}`
  const origin = new URL(c.req.url).origin
  c.header('Cache-Control', preview ? 'no-store' : 'public, max-age=0, must-revalidate')

  const slug = collection.type === 'single' ? SINGLE_SLUG : c.req.param('slug')
  if (slug) {
    const row = await c.env.DB.prepare(
      `SELECT * FROM entries WHERE collection = ? AND slug = ? ${visible}`,
    )
      .bind(name, slug)
      .first<EntryRow>()
    if (row) return c.json(toPublicEntry(row, collection, preview, origin, locale))

    // ¿Es una dirección antigua? Se redirige a la actual, conservando ?preview.
    const moved = await c.env.DB.prepare(
      `SELECT e.slug FROM redirects r JOIN entries e ON e.id = r.entry_id
       WHERE r.collection = ? AND r.from_slug = ? ${visible.replaceAll('AND ', 'AND e.')}`,
    )
      .bind(name, slug)
      .first<{ slug: string }>()
    if (!moved) return c.json({ error: 'No encontrado' }, 404)
    const target = new URL(c.req.url)
    target.pathname = `/api/content/${encodeURIComponent(name)}/${encodeURIComponent(moved.slug)}`
    return c.redirect(target.toString(), 301)
  }

  const { results } = await c.env.DB.prepare(
    `SELECT * FROM entries WHERE collection = ? ${visible} ORDER BY position, created_at`,
  )
    .bind(name)
    .all<EntryRow>()
  return c.json(results.map((r) => toPublicEntry(r, collection, preview, origin, locale)))
})

app.route('/api', pub)

// Archivos subidos. Las claves nunca se reutilizan, así que se pueden cachear para siempre.
app.get('/media/:key{.+}', async (c) => {
  const object = await c.env.MEDIA.get(c.req.param('key'))
  if (!object) return c.notFound()
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('Access-Control-Allow-Origin', '*')
  return new Response(object.body, { headers })
})

// ===========================================================================
// API del panel
// ===========================================================================

const admin = new Hono<AppEnv>()
// Las peticiones JSON de otro origen ya las frena el navegador (CORS); csrf()
// cubre las de formulario, como la subida de archivos.
admin.use('*', csrf())
admin.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  await next()
})

admin.post('/login', async (c) => {
  const body = await c.req
    .json<{ email?: string; password?: string }>()
    .catch(() => ({}) as { email?: string; password?: string })
  const email = String(body.email ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!email || !password) return c.json({ error: 'Escribe tu correo y tu contraseña.' }, 400)

  if (await tooManyFailures(c.env.DB, email))
    return c.json({ error: 'Demasiados intentos. Espera 15 minutos y vuelve a probar.' }, 429)

  const user = await c.env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; password_hash: string }>()
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await recordFailure(c.env.DB, email)
    return c.json({ error: 'El correo o la contraseña no coinciden.' }, 401)
  }
  await startSession(c, user.id)
  return c.json({ ok: true })
})

admin.post('/logout', async (c) => {
  await endSession(c)
  return c.json({ ok: true })
})

admin.use('*', requireUser)

admin.get('/me', (c) =>
  c.json({ user: c.get('user'), site: config.site, locales: locales?.list ?? [], collections: config.collections }),
)

admin.post('/password', async (c) => {
  const { current, next } = await c.req.json<{ current: string; next: string }>()
  const user = c.get('user')
  const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ password_hash: string }>()
  if (!row || !(await verifyPassword(String(current), row.password_hash)))
    return c.json({ error: 'La contraseña actual no es correcta.' }, 400)
  if (String(next).length < MIN_PASSWORD_LENGTH)
    return c.json({ error: `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.` }, 400)
  await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
    .bind(await hashPassword(String(next)), user.id)
    .run()
  await endOtherSessions(c, user.id)
  // Cambiar la contraseña también desconecta a los asistentes.
  await revokeAllGrants(oauthOf(c), user.id)
  return c.json({ ok: true })
})

// --- Asistentes conectados -----------------------------------------------------

const oauthOf = (c: Context<AppEnv>) => c.env.OAUTH_PROVIDER as OAuthHelpers

async function userGrants(oauth: OAuthHelpers, userId: string) {
  const grants = []
  let cursor: string | undefined
  do {
    const page = await oauth.listUserGrants(userId, { cursor })
    grants.push(...page.items)
    cursor = page.cursor
  } while (cursor)
  return grants
}

async function revokeAllGrants(oauth: OAuthHelpers, userId: string) {
  for (const grant of await userGrants(oauth, userId)) await oauth.revokeGrant(grant.id, userId)
}

admin.get('/assistants', async (c) => {
  const grants = await userGrants(oauthOf(c), c.get('user').id)
  return c.json({
    assistants: grants
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((g) => ({
        id: g.id,
        name: String(g.metadata?.clientName ?? 'Asistente'),
        domain: g.metadata?.clientDomain ?? null,
        canPublish: g.scope.includes('publicar'),
        connectedAt: new Date(g.createdAt * 1000).toISOString(),
      })),
  })
})

admin.delete('/assistants/:id', async (c) => {
  await oauthOf(c).revokeGrant(c.req.param('id'), c.get('user').id)
  return c.json({ ok: true })
})

// --- Contenido --------------------------------------------------------------

/** Resumen para la página de inicio del panel. */
admin.get('/overview', async (c) => {
  await cleanup(c.env.DB)
  const { results } = await c.env.DB.prepare(
    'SELECT collection, draft, published, updated_at FROM entries WHERE deleted_at IS NULL',
  ).all<Pick<EntryRow, 'collection' | 'draft' | 'published' | 'updated_at'>>()
  const summary: Record<string, { total: number; pending: number; updatedAt: string | null }> = {}
  for (const name of Object.keys(config.collections))
    summary[name] = { total: 0, pending: 0, updatedAt: null }
  for (const r of results) {
    const s = summary[r.collection]
    if (!s) continue
    s.total++
    if (statusOf(r) !== 'published') s.pending++
    if (!s.updatedAt || r.updated_at > s.updatedAt) s.updatedAt = r.updated_at
  }
  return c.json(summary)
})

admin.get('/collections/:name', async (c) => {
  const name = c.req.param('name')
  const collection = collectionOf(name)
  if (!collection) return c.json({ error: 'Esa sección no existe.' }, 404)
  if (collection.type === 'single')
    return c.json({ entry: toAdminEntry(await singleEntry(c.env.DB, name, collection), collection) })
  return c.json(await listEntries(c.env.DB, name, collection))
})

admin.post('/collections/:name/entries', async (c) => {
  const body = await c.req.json<{ data?: unknown }>().catch(() => ({}) as { data?: unknown })
  return c.json({ entry: await createEntry(ctxOf(c), actorOf(c), c.req.param('name'), body.data) }, 201)
})

admin.get('/entries/:id', async (c) => {
  const loaded = await loadEntry(c.env.DB, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  return c.json({ entry: toAdminEntry(loaded.row, loaded.collection) })
})

admin.put('/entries/:id', async (c) => {
  const body = await c.req.json<{ data: unknown; version: number; slug?: string }>()
  if (typeof body.version !== 'number') return c.json({ error: 'Falta la versión.' }, 400)
  return c.json({ entry: await saveDraft(ctxOf(c), actorOf(c), c.req.param('id'), body) })
})

admin.post('/entries/:id/publish', async (c) => {
  const { version } = await c.req.json<{ version: number }>()
  if (typeof version !== 'number') return c.json({ error: 'Falta la versión.' }, 400)
  return c.json({ entry: await publishEntry(ctxOf(c), actorOf(c), c.req.param('id'), version) })
})

admin.post('/entries/:id/unpublish', async (c) =>
  c.json({ entry: await unpublishEntry(ctxOf(c), actorOf(c), c.req.param('id')) }),
)

admin.delete('/entries/:id', async (c) => {
  const loaded = await loadEntry(c.env.DB, c.req.param('id'))
  if (!loaded) return c.json({ ok: true })
  if (loaded.collection.type === 'single')
    return c.json({ error: 'Esta página no se puede eliminar.' }, 400)
  const { row } = loaded
  if (row.version === 1 && row.first_published_at === null) {
    // Creada con "Nuevo" y nunca guardada: no hay nada que recuperar.
    await c.env.DB.prepare('DELETE FROM entries WHERE id = ?').bind(row.id).run()
    return c.json({ ok: true })
  }
  // A la papelera; se borra de verdad a los TRASH_DAYS días (ver cleanup).
  await c.env.DB.prepare('UPDATE entries SET deleted_at = ? WHERE id = ?').bind(now(), row.id).run()
  if (row.published !== null) notifySite(ctxOf(c))
  return c.json({ ok: true })
})

/** Sacar de la papelera: vuelve tal como estaba, publicada o no. */
admin.post('/entries/:id/recover', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM entries WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(c.req.param('id'))
    .first<EntryRow>()
  if (!row) return c.json({ error: 'Ya no está en la papelera.' }, 404)
  await c.env.DB.prepare('UPDATE entries SET deleted_at = NULL WHERE id = ?').bind(row.id).run()
  if (row.published !== null) notifySite(ctxOf(c))
  return c.json({ ok: true, published: row.published !== null })
})

admin.post('/collections/:name/order', async (c) => {
  const name = c.req.param('name')
  const { ids } = await c.req.json<{ ids: string[] }>()
  if (!Array.isArray(ids)) return c.json({ error: 'Orden inválido' }, 400)
  await c.env.DB.batch(
    ids.map((entryId, i) =>
      c.env.DB.prepare('UPDATE entries SET position = ? WHERE id = ? AND collection = ?').bind(
        i + 1,
        entryId,
        name,
      ),
    ),
  )
  // El orden es visible en el sitio de inmediato: no pasa por borrador.
  notifySite(ctxOf(c))
  return c.json({ ok: true })
})

admin.get('/entries/:id/revisions', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.action, r.data, r.via, r.created_at AS createdAt, u.name AS userName
     FROM revisions r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.entry_id = ? ORDER BY r.created_at DESC`,
  )
    .bind(c.req.param('id'))
    .all<{ data: string }>()
  return c.json({ revisions: results.map((r) => ({ ...r, data: JSON.parse(r.data) })) })
})

admin.post('/entries/:id/restore', async (c) => {
  const { revisionId, version } = await c.req.json<{ revisionId: string; version: number }>()
  return c.json({ entry: await restoreRevision(ctxOf(c), actorOf(c), c.req.param('id'), revisionId, version) })
})

// --- Archivos ----------------------------------------------------------------

admin.post('/media', async (c) => {
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) return c.json({ error: 'No llegó ningún archivo.' }, 400)
  const ext = IMAGE_TYPES[file.type]
  if (!ext) return c.json({ error: 'Solo se pueden subir imágenes JPG, PNG, WebP, AVIF o GIF.' }, 400)
  if (file.size > MAX_UPLOAD_BYTES)
    return c.json({ error: 'La imagen pesa demasiado (máximo 15 MB).' }, 400)

  const d = new Date()
  const base = slugify(file.name.replace(/\.[^.]+$/, '')).slice(0, 40)
  const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${id().slice(0, 8)}-${base}.${ext}`
  const toInt = (v: FormDataEntryValue | null) => {
    const n = Number(v)
    return Number.isInteger(n) && n > 0 ? n : null
  }
  const width = toInt(form.get('width'))
  const height = toInt(form.get('height'))

  await c.env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: file.type } })
  await c.env.DB.prepare(
    'INSERT INTO media (key, filename, mime, size, width, height, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(key, file.name, file.type, file.size, width, height, c.get('user').id)
    .run()
  return c.json({ key, url: `/media/${key}`, alt: '', width, height }, 201)
})

admin.get('/media', async (c) => c.json({ media: await listMedia(c.env.DB) }))

// --- Extensiones del sitio (extensions/api.ts) ---------------------------------
// Van después de las rutas de Atril: si un nombre choca, gana Atril.
for (const [name, routes] of Object.entries(extensions.admin ?? {})) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Nombre de extensión inválido: "${name}"`)
  admin.route(`/${name}`, routes)
}

app.route('/api/admin', admin)
app.route('/authorize', authorize)
app.all('/api/*', (c) => c.json({ error: 'No encontrado' }, 404))

// Todo lo demás es el panel (SPA servida como assets estáticos).
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

/**
 * El proveedor OAuth atiende /mcp (con token), /oauth/* y /.well-known/*; todo lo demás
 * pasa a la app de arriba.
 */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return oauthProvider(new URL(request.url).origin, app, mcpHandler).fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
