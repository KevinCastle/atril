import { computed, reactive, watch } from 'vue'
import type { AtrilConfig, Collection } from '../shared/config.ts'
import { localesOf } from '../shared/i18n.ts'
import type { User } from '../worker/types.ts'
import { api } from './api.ts'

interface Session {
  ready: boolean
  user: User | null
  site: AtrilConfig['site'] | null
  /** Idiomas del contenido (vacío si es uno solo). El primero es el principal. */
  locales: string[]
  collections: Record<string, Collection>
  /** Idioma que se está editando. Se recuerda entre entradas y visitas. */
  editLocale: string
}

const LOCALE_KEY = 'atril:idioma'
export const session = reactive<Session>({
  ready: false,
  user: null,
  site: null,
  locales: [],
  collections: {},
  editLocale: localStorage.getItem(LOCALE_KEY) ?? '',
})
watch(() => session.editLocale, (l) => localStorage.setItem(LOCALE_KEY, l))

/** Los idiomas del sitio con su principal, o null si es uno solo. */
export const siteLocales = computed(() => localesOf({ locales: session.locales }))

export async function loadSession(): Promise<boolean> {
  try {
    const me = await api.get<{
      user: User
      site: AtrilConfig['site']
      locales?: string[]
      collections: Record<string, Collection>
    }>('/me')
    Object.assign(session, me, { locales: me.locales ?? [], ready: true })
    if (!session.locales.includes(session.editLocale)) session.editLocale = session.locales[0] ?? ''
    document.title = `Panel · ${me.site.name}`
    return true
  } catch {
    Object.assign(session, { ready: true, user: null })
    return false
  }
}

export function clearSession() {
  session.user = null
}

// --- Avisos breves -----------------------------------------------------------

export interface Toast {
  id: number
  kind: 'ok' | 'error'
  text: string
}
export const toasts = reactive<Toast[]>([])
let seq = 0
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  const t = { id: ++seq, kind, text }
  // Un aviso de éxito deja obsoletos los errores anteriores.
  if (kind === 'ok') toasts.splice(0, toasts.length, ...toasts.filter((x) => x.kind === 'ok'))
  toasts.push(t)
  if (toasts.length > 3) toasts.shift()
  setTimeout(() => {
    const i = toasts.findIndex((x) => x.id === t.id)
    if (i >= 0) toasts.splice(i, 1)
  }, kind === 'error' ? 7000 : 3500)
}

// --- Fechas ------------------------------------------------------------------

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' })
export function timeAgo(iso: string | null): string {
  if (!iso) return '—'
  const secs = (new Date(iso).getTime() - Date.now()) / 1000
  const abs = Math.abs(secs)
  if (abs < 60) return 'hace un momento'
  if (abs < 3600) return rtf.format(Math.round(secs / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(secs / 3600), 'hour')
  if (abs < 86400 * 7) return rtf.format(Math.round(secs / 86400), 'day')
  return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
}
