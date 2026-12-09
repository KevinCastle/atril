import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { AppEnv, User } from './types.ts'

const COOKIE = 'atril_session'
const SESSION_DAYS = 30
const MAX_FAILURES = 8
const FAILURE_WINDOW_MIN = 15

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, (c) =>
    c === '+' ? '-' : c === '/' ? '_' : '',
  )
}

const isLocal = (c: Context) => new URL(c.req.url).hostname === 'localhost'

function setSessionCookie(c: Context<AppEnv>, token: string, expires: Date) {
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: !isLocal(c),
    sameSite: 'Lax',
    path: '/',
    expires,
  })
}

export async function startSession(c: Context<AppEnv>, userId: string) {
  const token = randomToken()
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5)
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, expires.toISOString())
    .run()
  setSessionCookie(c, token, expires)
}

export async function endSession(c: Context<AppEnv>) {
  const token = getCookie(c, COOKIE)
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256(token)).run()
  deleteCookie(c, COOKIE, { path: '/' })
}

export async function endOtherSessions(c: Context<AppEnv>, userId: string) {
  const token = getCookie(c, COOKIE)
  const current = token ? await sha256(token) : ''
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?')
    .bind(userId, current)
    .run()
}

/** La persona con sesión abierta en el panel, o null. Renueva la sesión con el uso. */
export async function sessionUser(c: Context<AppEnv>): Promise<User | null> {
  const token = getCookie(c, COOKIE)
  if (!token) return null
  const sessionId = await sha256(token)
  const row = await c.env.DB.prepare(
    `SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.expires_at > ?`,
  )
    .bind(sessionId, new Date().toISOString())
    .first<User & { expires_at: string }>()
  if (!row) {
    deleteCookie(c, COOKIE, { path: '/' })
    return null
  }
  // La sesión se renueva con el uso, a lo más una vez al día para no escribir en cada petición.
  if (Date.parse(row.expires_at) < Date.now() + (SESSION_DAYS - 1) * 864e5) {
    const expires = new Date(Date.now() + SESSION_DAYS * 864e5)
    await c.env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
      .bind(expires.toISOString(), sessionId)
      .run()
    setSessionCookie(c, token, expires)
  }
  const { expires_at: _, ...user } = row
  return user
}

/** Exige una sesión válida y deja la persona en c.var.user. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await sessionUser(c)
  if (!user) return c.json({ error: 'Tu sesión terminó. Vuelve a entrar.' }, 401)
  c.set('user', user)
  await next()
}

export async function tooManyFailures(db: D1Database, email: string): Promise<boolean> {
  const since = new Date(Date.now() - FAILURE_WINDOW_MIN * 6e4).toISOString()
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM login_failures WHERE email = ? AND created_at > ?')
    .bind(email, since)
    .first<{ n: number }>()
  return (row?.n ?? 0) >= MAX_FAILURES
}

export async function recordFailure(db: D1Database, email: string) {
  const old = new Date(Date.now() - 864e5).toISOString()
  await db.batch([
    db.prepare('INSERT INTO login_failures (email) VALUES (?)').bind(email),
    db.prepare('DELETE FROM login_failures WHERE created_at < ?').bind(old),
  ])
}
