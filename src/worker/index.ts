import { Hono, type Context } from 'hono'
import { csrf } from 'hono/csrf'
import { HTTPException } from 'hono/http-exception'
import { FilterXSS } from 'xss'
import config from '../../atril.config.ts'
import { TRASH_DAYS, type Collection } from '../shared/config.ts'
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from '../shared/password.ts'
import { emptyData, normalize, slugify, validate } from '../shared/validate.ts'
import {
  endOtherSessions,
  endSession,
  recordFailure,
  requireUser,
  startSession,
  tooManyFailures,
} from './auth.ts'
import type { AppEnv, EntryRow, Env } from './types.ts'

const SINGLE_SLUG = '_'
const MAX_REVISIONS = 50
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
const IMAGE_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
}

// HTML permitido en los campos de texto enriquecido.
const sanitizer = new FilterXSS({
  whiteList: {
    p: [], br: [], hr: [], strong: [], b: [], em: [], i: [], u: [], s: [],
    h2: [], h3: [], h4: [], ul: [], ol: [], li: [], blockquote: [], code: [], pre: [],
    a: ['href', 'target', 'rel'],
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style'],
})
const sanitizeHtml = (html: string) => sanitizer.process(html)

const collections: Record<string, Collection> = config.collections
const collectionOf = (name: string): Collection | undefined =>
  Object.hasOwn(collections, name) ? collections[name] : undefined

const now = () => new Date().toISOString()
const id = () => crypto.randomUUID()

function statusOf(row: Pick<EntryRow, 'draft' | 'published'>) {
  if (row.published === null) return 'draft' as const
  return row.published === row.draft ? ('published' as const) : ('changed' as const)
}

function toAdminEntry(row: EntryRow, collection: Collection) {
  const draft = JSON.parse(row.draft)
  return {
    id: row.id,
    collection: row.collection,
    slug: row.slug,
    data: draft,
    version: row.version,
    status: statusOf(row),
    problems: validate(collection.fields, draft),
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  }
}

/** Avisa al sitio para que se reconstruya (sitios estáticos). */
function notifySite(c: Context<AppEnv>) {
  const hook = c.env.DEPLOY_HOOK_URL
  if (!hook) return
  c.executionCtx.waitUntil(
    fetch(hook, { method: 'POST' }).catch((err) => console.error('deploy hook falló', err)),
  )
}

async function addRevision(
  env: Env,
  entryId: string,
  action: 'save' | 'publish' | 'unpublish' | 'restore',
  data: string,
  userId: string,
) {
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO revisions (id, entry_id, action, data, user_id) VALUES (?, ?, ?, ?, ?)',
    ).bind(id(), entryId, action, data, userId),
    env.DB.prepare(
      `DELETE FROM revisions WHERE entry_id = ?1 AND id NOT IN (
         SELECT id FROM revisions WHERE entry_id = ?1 ORDER BY created_at DESC LIMIT ?2)`,
    ).bind(entryId, MAX_REVISIONS),
  ])
}

const app = new Hono<AppEnv>()

app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse()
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

function toPublicEntry(row: EntryRow, preview: boolean, origin: string) {
  return {
    slug: row.slug,
    data: absolutize(JSON.parse(preview ? row.draft : (row.published as string)), origin),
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
    if (row) return c.json(toPublicEntry(row, preview, origin))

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
  return c.json(results.map((r) => toPublicEntry(r, preview, origin)))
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
  c.json({ user: c.get('user'), site: config.site, collections: config.collections }),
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
  return c.json({ ok: true })
})

// --- Contenido --------------------------------------------------------------

async function loadEntry(c: Context<AppEnv>, entryId: string) {
  const row = await c.env.DB.prepare('SELECT * FROM entries WHERE id = ? AND deleted_at IS NULL')
    .bind(entryId)
    .first<EntryRow>()
  const collection = row ? collectionOf(row.collection) : undefined
  return row && collection ? { row, collection } : null
}

/**
 * Borra de verdad lo que ya no sirve:
 * - Entradas creadas con "Nuevo" que nunca se guardaron ni publicaron. El panel las borra al salir;
 *   esto recoge las que quedaron si se cerró la pestaña. Un día de margen por si alguien sigue escribiendo.
 * - Lo que lleva más de TRASH_DAYS en la papelera.
 */
async function cleanup(db: D1Database) {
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

  if (collection.type === 'single') {
    let row = await c.env.DB.prepare('SELECT * FROM entries WHERE collection = ? AND slug = ?')
      .bind(name, SINGLE_SLUG)
      .first<EntryRow>()
    if (!row) {
      await c.env.DB.prepare(
        'INSERT OR IGNORE INTO entries (id, collection, slug, draft) VALUES (?, ?, ?, ?)',
      )
        .bind(id(), name, SINGLE_SLUG, JSON.stringify(emptyData(collection.fields)))
        .run()
      row = await c.env.DB.prepare('SELECT * FROM entries WHERE collection = ? AND slug = ?')
        .bind(name, SINGLE_SLUG)
        .first<EntryRow>()
    }
    return c.json({ entry: toAdminEntry(row!, collection) })
  }

  await cleanup(c.env.DB)
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM entries WHERE collection = ? ORDER BY position, created_at',
  )
    .bind(name)
    .all<EntryRow>()
  const titleOf = (r: EntryRow) =>
    String(JSON.parse(r.draft)[collection.titleField] ?? '') || 'Sin título'
  return c.json({
    items: results
      .filter((r) => !r.deleted_at)
      .map((r) => ({ id: r.id, slug: r.slug, title: titleOf(r), status: statusOf(r), updatedAt: r.updated_at })),
    trash: results
      .filter((r) => r.deleted_at)
      .sort((a, b) => b.deleted_at!.localeCompare(a.deleted_at!))
      .map((r) => ({
        id: r.id,
        title: titleOf(r),
        deletedAt: r.deleted_at,
        purgeAt: new Date(Date.parse(r.deleted_at!) + TRASH_DAYS * 864e5).toISOString(),
      })),
  })
})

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

admin.post('/collections/:name/entries', async (c) => {
  const name = c.req.param('name')
  const collection = collectionOf(name)
  if (!collection || collection.type !== 'list') return c.json({ error: 'Esa sección no existe.' }, 404)
  const body = await c.req.json<{ data?: unknown }>().catch(() => ({}) as { data?: unknown })
  const data = normalize(collection.fields, body.data ?? emptyData(collection.fields), sanitizeHtml)
  const title = String(data[collection.titleField] ?? '')
  const slug = await uniqueSlug(c.env.DB, name, slugify(title || collection.singular))
  const last = await c.env.DB.prepare('SELECT MAX(position) AS p FROM entries WHERE collection = ?')
    .bind(name)
    .first<{ p: number | null }>()
  const entryId = id()
  await c.env.DB.prepare(
    'INSERT INTO entries (id, collection, slug, position, draft, updated_by) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(entryId, name, slug, (last?.p ?? 0) + 1, JSON.stringify(data), c.get('user').id)
    .run()
  const loaded = await loadEntry(c, entryId)
  return c.json({ entry: toAdminEntry(loaded!.row, collection) }, 201)
})

admin.get('/entries/:id', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  return c.json({ entry: toAdminEntry(loaded.row, loaded.collection) })
})

const CONFLICT = {
  error:
    'Alguien más guardó cambios en esta página mientras la editabas. Recarga para ver la última versión antes de seguir.',
  conflict: true,
}

admin.put('/entries/:id', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  const { row, collection } = loaded
  const body = await c.req.json<{ data: unknown; version: number; slug?: string }>()

  const draft = JSON.stringify(normalize(collection.fields, body.data, sanitizeHtml))
  let slug = row.slug
  if (collection.type === 'list') {
    if (body.slug !== undefined && body.slug !== row.slug) {
      // Cambio manual del slug.
      slug = await uniqueSlug(c.env.DB, row.collection, slugify(String(body.slug)), row.id)
    } else if (row.first_published_at === null) {
      // Mientras nunca se haya publicado, el slug sigue al título: nadie tiene aún el enlace.
      const title = String((JSON.parse(draft) as Record<string, unknown>)[collection.titleField] ?? '')
      if (title) slug = await uniqueSlug(c.env.DB, row.collection, slugify(title), row.id)
    }
  }
  if (draft === row.draft && slug === row.slug) {
    return c.json({ entry: toAdminEntry(row, collection) })
  }

  const user = c.get('user')
  const res = await c.env.DB.prepare(
    `UPDATE entries SET draft = ?, slug = ?, version = version + 1, updated_at = ?, updated_by = ?
     WHERE id = ? AND version = ?`,
  )
    .bind(draft, slug, now(), user.id, row.id, body.version)
    .run()
  if (!res.meta.changes) return c.json(CONFLICT, 409)

  if (slug !== row.slug) {
    const db = c.env.DB
    await db.batch([
      // Volver a una dirección antigua propia: deja de ser redirección.
      db.prepare('DELETE FROM redirects WHERE collection = ? AND from_slug = ?').bind(row.collection, slug),
      // Si ya se publicó alguna vez, alguien puede tener el enlace viejo.
      ...(row.first_published_at
        ? [
            db.prepare(
              'INSERT OR REPLACE INTO redirects (collection, from_slug, entry_id) VALUES (?, ?, ?)',
            ).bind(row.collection, row.slug, row.id),
          ]
        : []),
    ])
  }

  await addRevision(c.env, row.id, 'save', draft, user.id)
  const fresh = await loadEntry(c, row.id)
  return c.json({ entry: toAdminEntry(fresh!.row, collection) })
})

admin.post('/entries/:id/publish', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  const { row, collection } = loaded
  const { version } = await c.req.json<{ version: number }>()

  const problems = validate(collection.fields, JSON.parse(row.draft))
  if (problems.length)
    return c.json({ error: 'Hay campos por corregir antes de publicar.', problems }, 422)

  const user = c.get('user')
  const t = now()
  const res = await c.env.DB.prepare(
    `UPDATE entries SET published = draft, published_at = ?1, first_published_at = COALESCE(first_published_at, ?1), updated_at = ?1, updated_by = ?, version = version + 1
     WHERE id = ? AND version = ?`,
  )
    .bind(t, user.id, row.id, version)
    .run()
  if (!res.meta.changes) return c.json(CONFLICT, 409)

  await addRevision(c.env, row.id, 'publish', row.draft, user.id)
  notifySite(c)
  const fresh = await loadEntry(c, row.id)
  return c.json({ entry: toAdminEntry(fresh!.row, collection) })
})

admin.post('/entries/:id/unpublish', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  const { row, collection } = loaded
  const user = c.get('user')
  await c.env.DB.prepare(
    `UPDATE entries SET published = NULL, published_at = NULL, updated_at = ?, updated_by = ?, version = version + 1
     WHERE id = ?`,
  )
    .bind(now(), user.id, row.id)
    .run()
  await addRevision(c.env, row.id, 'unpublish', row.draft, user.id)
  if (row.published !== null) notifySite(c)
  const fresh = await loadEntry(c, row.id)
  return c.json({ entry: toAdminEntry(fresh!.row, collection) })
})

admin.delete('/entries/:id', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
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
  if (row.published !== null) notifySite(c)
  return c.json({ ok: true })
})

/** Sacar de la papelera: vuelve tal como estaba, publicada o no. */
admin.post('/entries/:id/recover', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM entries WHERE id = ? AND deleted_at IS NOT NULL')
    .bind(c.req.param('id'))
    .first<EntryRow>()
  if (!row) return c.json({ error: 'Ya no está en la papelera.' }, 404)
  await c.env.DB.prepare('UPDATE entries SET deleted_at = NULL WHERE id = ?').bind(row.id).run()
  if (row.published !== null) notifySite(c)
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
  notifySite(c)
  return c.json({ ok: true })
})

admin.get('/entries/:id/revisions', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT r.id, r.action, r.data, r.created_at AS createdAt, u.name AS userName
     FROM revisions r LEFT JOIN users u ON u.id = r.user_id
     WHERE r.entry_id = ? ORDER BY r.created_at DESC`,
  )
    .bind(c.req.param('id'))
    .all<{ data: string }>()
  return c.json({ revisions: results.map((r) => ({ ...r, data: JSON.parse(r.data) })) })
})

admin.post('/entries/:id/restore', async (c) => {
  const loaded = await loadEntry(c, c.req.param('id'))
  if (!loaded) return c.json({ error: 'No encontramos esta entrada.' }, 404)
  const { row, collection } = loaded
  const { revisionId, version } = await c.req.json<{ revisionId: string; version: number }>()
  const rev = await c.env.DB.prepare('SELECT data FROM revisions WHERE id = ? AND entry_id = ?')
    .bind(revisionId, row.id)
    .first<{ data: string }>()
  if (!rev) return c.json({ error: 'No encontramos esa versión.' }, 404)

  // Se normaliza contra el esquema actual por si cambió desde entonces.
  const draft = JSON.stringify(normalize(collection.fields, JSON.parse(rev.data), sanitizeHtml))
  const user = c.get('user')
  const res = await c.env.DB.prepare(
    `UPDATE entries SET draft = ?, version = version + 1, updated_at = ?, updated_by = ?
     WHERE id = ? AND version = ?`,
  )
    .bind(draft, now(), user.id, row.id, version)
    .run()
  if (!res.meta.changes) return c.json(CONFLICT, 409)
  await addRevision(c.env, row.id, 'restore', draft, user.id)
  const fresh = await loadEntry(c, row.id)
  return c.json({ entry: toAdminEntry(fresh!.row, collection) })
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

admin.get('/media', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT key, filename, width, height, created_at AS createdAt FROM media ORDER BY created_at DESC LIMIT 200',
  ).all<{ key: string }>()
  return c.json({ media: results.map((m) => ({ ...m, url: `/media/${m.key}` })) })
})

app.route('/api/admin', admin)
app.all('/api/*', (c) => c.json({ error: 'No encontrado' }, 404))

// Todo lo demás es el panel (SPA servida como assets estáticos).
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default app
