/**
 * Operaciones de contenido. Las usan la API del panel y el endpoint MCP, para que un asistente
 * pase exactamente por las mismas reglas que una persona: validación, versiones e historial.
 */
import config from 'atril-site-config'
import { TRASH_DAYS, type AtrilConfig, type Collection } from '../shared/config.ts'
import { localesOf, textOf } from '../shared/i18n.ts'
import { emptyData, normalize, slugify, validate } from '../shared/validate.ts'
import { sanitizeHtml } from './sanitize.ts'
import type { EntryRow, Env } from './types.ts'

export const SINGLE_SLUG = '_'
const MAX_REVISIONS = 50

export { sanitizeHtml }

const collections: Record<string, Collection> = config.collections
/** Idiomas del sitio (null si es uno solo). */
export const locales = localesOf(config as AtrilConfig)
export const collectionOf = (name: string): Collection | undefined =>
  Object.hasOwn(collections, name) ? collections[name] : undefined

export const now = () => new Date().toISOString()
export const id = () => crypto.randomUUID()

/** Error con un mensaje para la persona (o el asistente) y el código HTTP que le corresponde. */
export class ContentError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409 | 422,
    public extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

const CONFLICT_MESSAGE =
  'Alguien más guardó cambios en esta página mientras la editabas. Recarga para ver la última versión antes de seguir.'
const conflict = () => new ContentError(CONFLICT_MESSAGE, 409, { conflict: true })
const notFound = () => new ContentError('No encontramos esta entrada.', 404)

/** Quién actúa: la persona y, si va por un asistente, cuál. */
export interface Actor {
  userId: string
  via?: string | null
}

/** Lo que necesita una operación del entorno: la base y cómo avisar al sitio. */
export interface Ctx {
  env: Env
  waitUntil: (p: Promise<unknown>) => void
}

export function statusOf(row: Pick<EntryRow, 'draft' | 'published'>) {
  if (row.published === null) return 'draft' as const
  return row.published === row.draft ? ('published' as const) : ('changed' as const)
}

export function toAdminEntry(row: EntryRow, collection: Collection) {
  // Normalizado para que el panel reciba siempre la forma actual (por ejemplo, si se agregó un idioma).
  const draft = normalize(collection.fields, JSON.parse(row.draft), sanitizeHtml, locales)
  return {
    id: row.id,
    collection: row.collection,
    slug: row.slug,
    data: draft,
    version: row.version,
    status: statusOf(row),
    problems: validate(collection.fields, draft, '', locales),
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  }
}
export type AdminEntry = ReturnType<typeof toAdminEntry>

/** Avisa al sitio para que se reconstruya (sitios estáticos). */
export function notifySite(ctx: Ctx) {
  const hook = ctx.env.DEPLOY_HOOK_URL
  if (!hook) return
  ctx.waitUntil(fetch(hook, { method: 'POST' }).catch((err) => console.error('deploy hook falló', err)))
}

async function addRevision(
  env: Env,
  entryId: string,
  action: 'save' | 'publish' | 'unpublish' | 'restore',
  data: string,
  actor: Actor,
) {
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO revisions (id, entry_id, action, data, user_id, via) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(id(), entryId, action, data, actor.userId, actor.via ?? null),
    env.DB.prepare(
      `DELETE FROM revisions WHERE entry_id = ?1 AND id NOT IN (
         SELECT id FROM revisions WHERE entry_id = ?1 ORDER BY created_at DESC LIMIT ?2)`,
    ).bind(entryId, MAX_REVISIONS),
  ])
}

export async function loadEntry(db: D1Database, entryId: string) {
  const row = await db
    .prepare('SELECT * FROM entries WHERE id = ? AND deleted_at IS NULL')
    .bind(entryId)
    .first<EntryRow>()
  const collection = row ? collectionOf(row.collection) : undefined
  return row && collection ? { row, collection } : null
}

async function mustLoad(db: D1Database, entryId: string) {
  const loaded = await loadEntry(db, entryId)
  if (!loaded) throw notFound()
  return loaded
}

/**
 * Borra de verdad lo que ya no sirve:
 * - Entradas creadas con "Nuevo" que nunca se guardaron ni publicaron. El panel las borra al salir;
 *   esto recoge las que quedaron si se cerró la pestaña. Un día de margen por si alguien sigue escribiendo.
 * - Lo que lleva más de TRASH_DAYS en la papelera.
 */
export async function cleanup(db: D1Database) {
  await db.batch([
    db
      .prepare(
        `DELETE FROM entries WHERE version = 1 AND published IS NULL AND first_published_at IS NULL
         AND slug <> ? AND created_at < ?`,
      )
      .bind(SINGLE_SLUG, new Date(Date.now() - 864e5).toISOString()),
    db
      .prepare('DELETE FROM entries WHERE deleted_at < ?')
      .bind(new Date(Date.now() - TRASH_DAYS * 864e5).toISOString()),
  ])
}

/** La entrada de una página única; se crea vacía la primera vez. */
export async function singleEntry(db: D1Database, name: string, collection: Collection) {
  const find = () =>
    db.prepare('SELECT * FROM entries WHERE collection = ? AND slug = ?').bind(name, SINGLE_SLUG).first<EntryRow>()
  let row = await find()
  if (!row) {
    await db
      .prepare('INSERT OR IGNORE INTO entries (id, collection, slug, draft) VALUES (?, ?, ?, ?)')
      .bind(id(), name, SINGLE_SLUG, JSON.stringify(emptyData(collection.fields, locales)))
      .run()
    row = await find()
  }
  return row!
}

/** Las entradas de una sección, en orden, más lo que está en la papelera. */
export async function listEntries(db: D1Database, name: string, collection: Collection & { type: 'list' }) {
  await cleanup(db)
  const { results } = await db
    .prepare('SELECT * FROM entries WHERE collection = ? ORDER BY position, created_at')
    .bind(name)
    .all<EntryRow>()
  const titleOf = (r: EntryRow) => textOf(JSON.parse(r.draft)[collection.titleField], locales) || 'Sin título'
  return {
    items: results
      .filter((r) => !r.deleted_at)
      .map((r) => ({ id: r.id, slug: r.slug, title: titleOf(r), status: statusOf(r), updatedAt: r.updated_at })),
    trash: results
      .filter((r) => r.deleted_at)
      .sort((a, b) => b.deleted_at!.localeCompare(a.deleted_at!))
      .map((r) => ({
        id: r.id,
        title: titleOf(r),
        deletedAt: r.deleted_at!,
        purgeAt: new Date(Date.parse(r.deleted_at!) + TRASH_DAYS * 864e5).toISOString(),
      })),
  }
}

/**
 * Un slug libre en la colección. Cuentan como ocupados los de otras entradas (también las de la
 * papelera) y las direcciones antiguas de otras entradas, para no robarles sus enlaces viejos.
 */
async function uniqueSlug(db: D1Database, collection: string, base: string, exceptId = '') {
  let slug = base
  for (let n = 2; ; n++) {
    const taken = await db
      .prepare(
        `SELECT 1 FROM entries WHERE collection = ?1 AND slug = ?2 AND id <> ?3
         UNION ALL SELECT 1 FROM redirects WHERE collection = ?1 AND from_slug = ?2 AND entry_id <> ?3`,
      )
      .bind(collection, slug, exceptId)
      .first()
    if (!taken) return slug
    slug = `${base}-${n}`
  }
}

export async function createEntry(ctx: Ctx, actor: Actor, name: string, input?: unknown) {
  const collection = collectionOf(name)
  if (!collection || collection.type !== 'list') throw new ContentError('Esa sección no existe.', 404)
  const db = ctx.env.DB
  const data = normalize(collection.fields, input ?? emptyData(collection.fields, locales), sanitizeHtml, locales)
  const title = textOf(data[collection.titleField], locales)
  const slug = await uniqueSlug(db, name, slugify(title || collection.singular))
  const last = await db
    .prepare('SELECT MAX(position) AS p FROM entries WHERE collection = ?')
    .bind(name)
    .first<{ p: number | null }>()
  const entryId = id()
  await db
    .prepare('INSERT INTO entries (id, collection, slug, position, draft, updated_by) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(entryId, name, slug, (last?.p ?? 0) + 1, JSON.stringify(data), actor.userId)
    .run()
  return toAdminEntry((await loadEntry(db, entryId))!.row, collection)
}

/**
 * Guarda el borrador. `version` es la que leyó quien edita: si alguien guardó entremedio, 409.
 * Sin `version` se usa la actual (solo el MCP lo permite, que siempre parte de lo último).
 */
export async function saveDraft(
  ctx: Ctx,
  actor: Actor,
  entryId: string,
  input: { data: unknown; version?: number; slug?: string },
) {
  const db = ctx.env.DB
  const { row, collection } = await mustLoad(db, entryId)
  const draft = JSON.stringify(normalize(collection.fields, input.data, sanitizeHtml, locales))
  let slug = row.slug
  if (collection.type === 'list') {
    if (input.slug !== undefined && input.slug !== row.slug) {
      // Cambio manual del slug.
      slug = await uniqueSlug(db, row.collection, slugify(String(input.slug)), row.id)
    } else if (row.first_published_at === null) {
      // Mientras nunca se haya publicado, el slug sigue al título: nadie tiene aún el enlace.
      const title = textOf((JSON.parse(draft) as Record<string, unknown>)[collection.titleField], locales)
      if (title) slug = await uniqueSlug(db, row.collection, slugify(title), row.id)
    }
  }
  if (draft === row.draft && slug === row.slug) return toAdminEntry(row, collection)

  const res = await db
    .prepare(
      `UPDATE entries SET draft = ?, slug = ?, version = version + 1, updated_at = ?, updated_by = ?
       WHERE id = ? AND version = ?`,
    )
    .bind(draft, slug, now(), actor.userId, row.id, input.version ?? row.version)
    .run()
  if (!res.meta.changes) throw conflict()

  if (slug !== row.slug) {
    await db.batch([
      // Volver a una dirección antigua propia: deja de ser redirección.
      db.prepare('DELETE FROM redirects WHERE collection = ? AND from_slug = ?').bind(row.collection, slug),
      // Si ya se publicó alguna vez, alguien puede tener el enlace viejo.
      ...(row.first_published_at
        ? [
            db
              .prepare('INSERT OR REPLACE INTO redirects (collection, from_slug, entry_id) VALUES (?, ?, ?)')
              .bind(row.collection, row.slug, row.id),
          ]
        : []),
    ])
  }

  await addRevision(ctx.env, row.id, 'save', draft, actor)
  return toAdminEntry((await loadEntry(db, row.id))!.row, collection)
}

export async function publishEntry(ctx: Ctx, actor: Actor, entryId: string, version?: number) {
  const db = ctx.env.DB
  const { row, collection } = await mustLoad(db, entryId)
  const problems = validate(collection.fields, normalize(collection.fields, JSON.parse(row.draft), sanitizeHtml, locales), '', locales)
  if (problems.length) throw new ContentError('Hay campos por corregir antes de publicar.', 422, { problems })

  const t = now()
  const res = await db
    .prepare(
      `UPDATE entries SET published = draft, published_at = ?1, first_published_at = COALESCE(first_published_at, ?1),
       updated_at = ?1, updated_by = ?2, version = version + 1
       WHERE id = ?3 AND version = ?4`,
    )
    .bind(t, actor.userId, row.id, version ?? row.version)
    .run()
  if (!res.meta.changes) throw conflict()

  await addRevision(ctx.env, row.id, 'publish', row.draft, actor)
  notifySite(ctx)
  return toAdminEntry((await loadEntry(db, row.id))!.row, collection)
}

export async function unpublishEntry(ctx: Ctx, actor: Actor, entryId: string) {
  const db = ctx.env.DB
  const { row, collection } = await mustLoad(db, entryId)
  await db
    .prepare(
      `UPDATE entries SET published = NULL, published_at = NULL, updated_at = ?, updated_by = ?, version = version + 1
       WHERE id = ?`,
    )
    .bind(now(), actor.userId, row.id)
    .run()
  await addRevision(ctx.env, row.id, 'unpublish', row.draft, actor)
  if (row.published !== null) notifySite(ctx)
  return toAdminEntry((await loadEntry(db, row.id))!.row, collection)
}

export async function restoreRevision(ctx: Ctx, actor: Actor, entryId: string, revisionId: string, version: number) {
  const db = ctx.env.DB
  const { row, collection } = await mustLoad(db, entryId)
  const rev = await db
    .prepare('SELECT data FROM revisions WHERE id = ? AND entry_id = ?')
    .bind(revisionId, row.id)
    .first<{ data: string }>()
  if (!rev) throw new ContentError('No encontramos esa versión.', 404)

  // Se normaliza contra el esquema actual por si cambió desde entonces.
  const draft = JSON.stringify(normalize(collection.fields, JSON.parse(rev.data), sanitizeHtml, locales))
  const res = await db
    .prepare('UPDATE entries SET draft = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?')
    .bind(draft, now(), actor.userId, row.id, version)
    .run()
  if (!res.meta.changes) throw conflict()
  await addRevision(ctx.env, row.id, 'restore', draft, actor)
  return toAdminEntry((await loadEntry(db, row.id))!.row, collection)
}

/** Imágenes subidas, de la más nueva a la más vieja. */
export async function listMedia(db: D1Database, limit = 200) {
  const { results } = await db
    .prepare('SELECT key, filename, width, height, created_at AS createdAt FROM media ORDER BY created_at DESC LIMIT ?')
    .bind(limit)
    .all<{ key: string; filename: string; width: number | null; height: number | null; createdAt: string }>()
  return results.map((m) => ({ ...m, url: `/media/${m.key}` }))
}
