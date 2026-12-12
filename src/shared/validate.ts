import type { Field, Fields, ImageValue } from './config.ts'
import { isLocaleMap, isLocalized, type Locales } from './i18n.ts'

export interface Problem {
  /** Ruta del campo: "titulo", "servicios.2.precio". */
  path: string
  message: string
}

type Data = Record<string, unknown>

const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)

export function optionValues(field: Extract<Field, { type: 'select' }>): string[] {
  return Array.isArray(field.options) ? [...field.options] : Object.keys(field.options)
}

/** Valor vacío de un campo, para entradas nuevas e ítems nuevos de una lista. */
export function emptyValue(field: Field, locales: Locales | null = null): unknown {
  if (locales && isLocalized(field, locales)) return Object.fromEntries(locales.list.map((l) => [l, emptyValue(field)]))
  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'richtext':
    case 'url':
      return ''
    case 'boolean':
      return false
    case 'list':
      return []
    default:
      return null
  }
}

export function emptyData(fields: Fields, locales: Locales | null = null): Data {
  return Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, emptyValue(f, locales)]))
}

/**
 * Lleva lo que llegue del panel a la forma exacta del esquema: descarta claves
 * desconocidas, corrige tipos y sanea el HTML. Nunca falla: así un borrador
 * siempre se puede guardar.
 */
export function normalize(
  fields: Fields,
  input: unknown,
  sanitizeHtml: (html: string) => string,
  locales: Locales | null = null,
): Data {
  const src = isObj(input) ? input : {}
  const out: Data = {}
  for (const [key, field] of Object.entries(fields)) {
    out[key] = normalizeField(field, src[key], sanitizeHtml, locales)
  }
  return out
}

const TEXTUAL = new Set<Field['type']>(['text', 'textarea', 'richtext', 'url'])

/**
 * Además de normalizar, adapta el contenido cuando cambian los idiomas: un texto que no estaba
 * traducido pasa al idioma principal, y uno que deja de traducirse conserva el del principal.
 */
function normalizeField(field: Field, v: unknown, sanitizeHtml: (h: string) => string, locales: Locales | null): unknown {
  if (locales && isLocalized(field, locales)) {
    const map = isLocaleMap(v, locales) ? v : { [locales.default]: v }
    return Object.fromEntries(locales.list.map((l) => [l, normalizeValue(field, map[l], sanitizeHtml, locales)]))
  }
  if (locales && isLocaleMap(v, locales)) v = v[locales.default]
  // Sin idiomas declarados no se sabe cuáles eran: un texto guardado por idioma conserva el primero.
  else if (!locales && TEXTUAL.has(field.type) && isObj(v)) v = Object.values(v).find((x) => typeof x === 'string')
  return normalizeValue(field, v, sanitizeHtml, locales)
}

function normalizeValue(field: Field, v: unknown, sanitizeHtml: (h: string) => string, locales: Locales | null): unknown {
  switch (field.type) {
    case 'text':
    case 'url':
      return typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim() : ''
    case 'textarea':
      return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : ''
    case 'richtext': {
      const html = typeof v === 'string' ? sanitizeHtml(v).trim() : ''
      return html === '<p></p>' ? '' : html
    }
    case 'number': {
      if (v === '' || v === null || v === undefined) return null
      const n = typeof v === 'number' ? v : Number(v)
      return Number.isFinite(n) ? n : null
    }
    case 'boolean':
      return v === true
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
    case 'select':
      return typeof v === 'string' && optionValues(field).includes(v) ? v : null
    case 'image': {
      if (!isObj(v) || typeof v.key !== 'string' || typeof v.url !== 'string') return null
      const img: ImageValue = {
        key: v.key,
        url: v.url,
        alt: typeof v.alt === 'string' ? v.alt.trim() : '',
        width: typeof v.width === 'number' ? v.width : null,
        height: typeof v.height === 'number' ? v.height : null,
      }
      return img
    }
    case 'list':
      return Array.isArray(v) ? v.map((item) => normalize(field.fields, item, sanitizeHtml, locales)) : []
  }
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '').trim()

/**
 * Lo que impide publicar. Los mensajes van tal cual a la persona editora,
 * así que están escritos para alguien que no programa.
 *
 * Con varios idiomas solo se exige el principal (si falta una traducción, el sitio muestra el
 * principal). Los problemas de otro idioma llevan su ruta con `@idioma`: "titulo@es".
 */
export function validate(fields: Fields, data: Data, prefix = '', locales: Locales | null = null): Problem[] {
  const problems: Problem[] = []
  for (const [key, field] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${key}` : key
    const v = data[key]
    if (locales && isLocalized(field, locales)) {
      const map = isObj(v) ? v : {}
      for (const l of locales.list) {
        const main = l === locales.default
        checkValue(field, map[l], main ? path : `${path}@${l}`, ` (${l.toUpperCase()})`, main, problems, locales)
      }
    } else checkValue(field, v, path, '', true, problems, locales)
  }
  return problems
}

function checkValue(
  field: Field,
  v: unknown,
  path: string,
  langSuffix: string,
  enforceRequired: boolean,
  problems: Problem[],
  locales: Locales | null,
) {
  const label = `«${field.label}»${langSuffix}`
  const add = (message: string) => problems.push({ path, message })

  const empty =
    v === null ||
    v === undefined ||
    v === '' ||
    (field.type === 'richtext' && typeof v === 'string' && textOf(v) === '') ||
    (field.type === 'list' && Array.isArray(v) && v.length === 0)

  if (empty) {
    if (enforceRequired && field.required && field.type !== 'boolean') add(`${label} es obligatorio.`)
    return
  }

  switch (field.type) {
    case 'text':
    case 'textarea':
      if (field.max && String(v).length > field.max)
        add(`${label} admite hasta ${field.max} caracteres (tiene ${String(v).length}).`)
      break
    case 'url':
      if (!/^(https?:\/\/|mailto:|tel:|\/)/i.test(String(v)))
        add(`${label} debe ser un enlace completo, por ejemplo https://ejemplo.cl`)
      break
    case 'number':
      if (field.min !== undefined && (v as number) < field.min) add(`${label} debe ser ${field.min} o más.`)
      if (field.max !== undefined && (v as number) > field.max) add(`${label} debe ser ${field.max} o menos.`)
      break
    case 'image':
      if (!(v as ImageValue).alt) add(`Describe la imagen de ${label} (ayuda a personas ciegas y a Google).`)
      break
    case 'list': {
      const items = v as Data[]
      if (field.min && items.length < field.min) add(`${label} necesita al menos ${field.min} elementos.`)
      if (field.max && items.length > field.max) add(`${label} admite hasta ${field.max} elementos.`)
      items.forEach((item, i) => problems.push(...validate(field.fields, item, `${path}.${i}`, locales)))
      break
    }
  }
}

/** "Mi Servicio Ñandú" → "mi-servicio-nandu" */
export function slugify(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'entrada'
  )
}
