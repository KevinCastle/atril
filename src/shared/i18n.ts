/**
 * Idiomas del contenido.
 *
 * Si el sitio declara `locales: ['en', 'es']`, los campos de texto (text, textarea, richtext)
 * guardan una versión por idioma: `{ en: 'Hi', es: 'Hola' }`. El resto de los campos es igual en
 * todos los idiomas, salvo que el campo diga `localized: true` (o `false` para un texto que no se
 * traduce, como un nombre). Las listas nunca se traducen enteras: se traducen sus campos.
 *
 * El primer idioma es el principal: es el que se exige para publicar y el que se muestra cuando
 * falta una traducción.
 */
import type { Field } from './config.ts'

export interface Locales {
  list: string[]
  default: string
}

type Data = Record<string, unknown>
const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)

export function localesOf(config: { locales?: readonly string[] }): Locales | null {
  const list = [...new Set(config.locales ?? [])]
  return list.length ? { list, default: list[0] } : null
}

const TRANSLATED_BY_DEFAULT = new Set<Field['type']>(['text', 'textarea', 'richtext'])

export function isLocalized(field: Field, locales: Locales | null): boolean {
  if (!locales || field.type === 'list') return false
  return field.localized ?? TRANSLATED_BY_DEFAULT.has(field.type)
}

/** ¿Es un valor por idioma ({ en: …, es: … })? Una imagen ({ url, key… }) no lo es. */
export function isLocaleMap(v: unknown, locales: Locales): v is Data {
  return isObj(v) && Object.keys(v).length > 0 && Object.keys(v).every((k) => locales.list.includes(k))
}

const isBlank = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'string' && !v.replace(/<[^>]*>/g, '').trim())

/** El valor en un idioma, con el principal de respaldo si falta la traducción. */
export function inLocale(v: unknown, locale: string, locales: Locales): unknown {
  if (!isLocaleMap(v, locales)) return v
  return isBlank(v[locale]) ? v[locales.default] : v[locale]
}

/** El contenido tal como lo ve el sitio en un idioma: cada campo traducido queda como valor simple. */
export function resolveLocale(
  fields: Record<string, Field>,
  data: Data,
  locale: string,
  locales: Locales | null,
): Data {
  if (!locales) return data
  const out: Data = {}
  for (const [key, field] of Object.entries(fields)) {
    const v = data[key]
    if (field.type === 'list')
      out[key] = Array.isArray(v) ? v.map((item) => resolveLocale(field.fields, isObj(item) ? item : {}, locale, locales)) : []
    else out[key] = isLocalized(field, locales) ? inLocale(v, locale, locales) : v
  }
  return out
}

/** Texto de un campo para títulos y slugs (en el idioma principal). */
export function textOf(v: unknown, locales: Locales | null): string {
  const value = locales ? inLocale(v, locales.default, locales) : v
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}
