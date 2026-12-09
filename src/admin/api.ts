import type { Problem } from '../shared/validate.ts'

export type Status = 'draft' | 'published' | 'changed'

export interface AdminEntry {
  id: string
  collection: string
  slug: string
  data: Record<string, unknown>
  version: number
  status: Status
  problems: Problem[]
  updatedAt: string
  publishedAt: string | null
}

export interface ListItem {
  id: string
  slug: string
  title: string
  status: Status
  updatedAt: string
}

export interface TrashItem {
  id: string
  title: string
  deletedAt: string
  purgeAt: string
}

export interface Revision {
  id: string
  action: 'save' | 'publish' | 'unpublish' | 'restore'
  data: Record<string, unknown>
  createdAt: string
  userName: string | null
  /** El asistente con que se hizo el cambio (Claude, ChatGPT…), si no fue desde el panel. */
  via: string | null
}

export interface Assistant {
  id: string
  name: string
  domain: string | null
  canPublish: boolean
  connectedAt: string
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: { problems?: Problem[]; conflict?: boolean } = {},
  ) {
    super(message)
  }
}

let onUnauthorized: () => void = () => {}
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn)

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData
  let res: Response
  try {
    res = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'same-origin',
      headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('No hay conexión. Revisa tu internet e intenta otra vez.', 0)
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; problems?: Problem[]; conflict?: boolean }
  if (res.status === 401 && path !== '/login') onUnauthorized()
  if (!res.ok) throw new ApiError(json.error ?? 'Algo salió mal.', res.status, json)
  return json as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}
