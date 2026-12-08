import type { Field, Fields, ImageValue } from './config.ts'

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
export function emptyValue(field: Field): unknown {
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

export function emptyData(fields: Fields): Data {
  return Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, emptyValue(f)]))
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
): Data {
  const src = isObj(input) ? input : {}
  const out: Data = {}
  for (const [key, field] of Object.entries(fields)) {
    out[key] = normalizeValue(field, src[key], sanitizeHtml)
  }
  return out
}

function normalizeValue(field: Field, v: unknown, sanitizeHtml: (h: string) => string): unknown {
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
      return Array.isArray(v) ? v.map((item) => normalize(field.fields, item, sanitizeHtml)) : []
  }
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '').trim()

/**
 * Lo que impide publicar. Los mensajes van tal cual a la persona editora,
 * así que están escritos para alguien que no programa.
 */
export function validate(fields: Fields, data: Data, prefix = ''): Problem[] {
  const problems: Problem[] = []
  for (const [key, field] of Object.entries(fields)) {
    const path = prefix ? `${prefix}.${key}` : key
    const v = data[key]
    const add = (message: string) => problems.push({ path, message })

    const empty =
      v === null ||
      v === undefined ||
      v === '' ||
      (field.type === 'richtext' && typeof v === 'string' && textOf(v) === '') ||
      (field.type === 'list' && Array.isArray(v) && v.length === 0)

    if (empty) {
      if (field.required && field.type !== 'boolean') add(`«${field.label}» es obligatorio.`)
      continue
    }

    switch (field.type) {
      case 'text':
      case 'textarea':
        if (field.max && String(v).length > field.max)
          add(`«${field.label}» admite hasta ${field.max} caracteres (tiene ${String(v).length}).`)
        break
      case 'url':
        if (!/^(https?:\/\/|mailto:|tel:|\/)/i.test(String(v)))
          add(`«${field.label}» debe ser un enlace completo, por ejemplo https://ejemplo.cl`)
        break
      case 'number':
        if (field.min !== undefined && (v as number) < field.min)
          add(`«${field.label}» debe ser ${field.min} o más.`)
        if (field.max !== undefined && (v as number) > field.max)
          add(`«${field.label}» debe ser ${field.max} o menos.`)
        break
      case 'image':
        if (!(v as ImageValue).alt)
          add(`Describe la imagen de «${field.label}» (ayuda a personas ciegas y a Google).`)
        break
      case 'list': {
        const items = v as Data[]
        if (field.min && items.length < field.min)
          add(`«${field.label}» necesita al menos ${field.min} elementos.`)
        if (field.max && items.length > field.max)
          add(`«${field.label}» admite hasta ${field.max} elementos.`)
        items.forEach((item, i) => problems.push(...validate(field.fields, item, `${path}.${i}`)))
        break
      }
    }
  }
  return problems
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
