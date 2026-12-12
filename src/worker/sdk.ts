/**
 * Lo que una extensión de la API necesita (export "atril-cms/worker"). Una extensión es un archivo
 * `extensions/api.ts` en la carpeta del CMS del sitio:
 *
 *   import { Hono, defineApi, type AppEnv } from 'atril-cms/worker'
 *
 *   const reservas = new Hono<AppEnv>()
 *   reservas.get('/', (c) => c.json({ user: c.get('user') }))
 *
 *   export default defineApi({ admin: { reservas } })   // → /api/admin/reservas, con sesión
 */
import type { Hono } from 'hono'
import type { AppEnv } from './types.ts'

export { Hono } from 'hono'
export { HTTPException } from 'hono/http-exception'
export * as z from 'zod'
export { ContentError, id, now } from './content.ts'
export type { AppEnv, Env, User } from './types.ts'

export interface ApiExtension {
  /**
   * Rutas que se montan bajo /api/admin/<nombre>. Exigen sesión del panel (c.get('user')) y
   * tienen la misma protección CSRF que el resto de la API del panel.
   */
  admin?: Record<string, Hono<AppEnv>>
}

export const defineApi = (extension: ApiExtension): ApiExtension => extension
