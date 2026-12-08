export interface Env {
  DB: D1Database
  MEDIA: R2Bucket
  ASSETS: Fetcher
  /** Deploy hook del sitio (Cloudflare Pages, Vercel, Netlify…). Opcional. */
  DEPLOY_HOOK_URL?: string
  /** Si está definido, la API pública exige `Authorization: Bearer <READ_TOKEN>`. */
  READ_TOKEN?: string
  /** Secreto para ver borradores desde el sitio: ?preview=<PREVIEW_SECRET>. */
  PREVIEW_SECRET?: string
  /** Orígenes permitidos para la API pública, separados por coma. Por defecto "*". */
  ALLOWED_ORIGINS?: string
}

export interface User {
  id: string
  email: string
  name: string
}

export interface AppEnv {
  Bindings: Env
  Variables: { user: User }
}

export interface EntryRow {
  id: string
  collection: string
  slug: string
  position: number
  draft: string
  published: string | null
  version: number
  created_at: string
  updated_at: string
  published_at: string | null
  first_published_at: string | null
  updated_by: string | null
  deleted_at: string | null
}
