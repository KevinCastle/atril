import type { Field, Fields, ImageValue } from '../shared/config.ts'
import { isLocalized, type Locales } from '../shared/i18n.ts'

export interface Change {
  label: string
  before: string
  after: string
}

const EMPTY = '(vacío)'
const MAX_CHARS = 60

function cut(s: string) {
  const t = s.replace(/\s+/g, ' ').trim()
  if (!t) return EMPTY
  return t.length > MAX_CHARS ? `${t.slice(0, MAX_CHARS - 1)}…` : t
}

function preview(field: Field, value: unknown): string {
  switch (field.type) {
    case 'richtext':
      return cut(String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' '))
    case 'boolean':
      return value ? 'Sí' : 'No'
    case 'number':
      return typeof value === 'number' ? value.toLocaleString('es') : EMPTY
    case 'date':
      return typeof value === 'string' && value
        ? new Date(`${value}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' })
        : EMPTY
    case 'select': {
      if (value === null || value === undefined) return EMPTY
      const o = field.options
      return Array.isArray(o) ? String(value) : ((o as Record<string, string>)[String(value)] ?? String(value))
    }
    default:
      return cut(typeof value === 'string' ? value : '')
  }
}

function count(n: number) {
  return n ? `${n} ${n === 1 ? 'elemento' : 'elementos'}` : EMPTY
}

/** Qué campos cambiaron de una versión a otra, con un resumen legible de cada valor. */
export function changes(
  fields: Fields,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  locales: Locales | null = null,
): Change[] {
  const out: Change[] = []
  for (const [key, field] of Object.entries(fields)) {
    const a = before[key]
    const b = after[key]
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue

    // Un campo traducido se compara idioma por idioma: "Título (ES)".
    if (locales && isLocalized(field, locales)) {
      const byLang = (v: unknown, l: string) =>
        typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[l] : l === locales.default ? v : undefined
      for (const l of locales.list) {
        const la = byLang(a, l)
        const lb = byLang(b, l)
        if (JSON.stringify(la ?? '') === JSON.stringify(lb ?? '')) continue
        const one = changes({ [key]: { ...field, label: `${field.label} (${l.toUpperCase()})` } }, { [key]: la }, { [key]: lb })
        out.push(...one)
      }
      continue
    }
    const label = field.label

    if (field.type === 'image') {
      const ia = a as ImageValue | null
      const ib = b as ImageValue | null
      if (ia && ib && ia.url === ib.url) out.push({ label: `${label} (descripción)`, before: cut(ia.alt), after: cut(ib.alt) })
      else out.push({ label, before: ia ? 'una imagen' : EMPTY, after: ib ? (ia ? 'otra imagen' : 'una imagen') : EMPTY })
    } else if (field.type === 'list') {
      const la = Array.isArray(a) ? a.length : 0
      const lb = Array.isArray(b) ? b.length : 0
      out.push({ label, before: count(la), after: la === lb ? `${count(lb)}, con cambios` : count(lb) })
    } else {
      out.push({ label, before: preview(field, a), after: preview(field, b) })
    }
  }
  return out
}
