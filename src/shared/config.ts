/**
 * Definición del contenido de un sitio.
 *
 * El desarrollador describe aquí qué se puede editar (colecciones y campos);
 * el panel genera los formularios a partir de esto y la API valida contra esto.
 * No hay nada que la persona dueña del sitio tenga que entender de este archivo.
 */

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------

interface BaseField {
  /** Etiqueta visible en el panel. */
  label: string
  /** Texto de ayuda bajo el campo, en lenguaje simple. */
  help?: string
  /** Obligatorio para publicar (un borrador puede guardarse incompleto). */
  required?: boolean
  /**
   * Si el sitio tiene varios idiomas: si este campo tiene una versión por idioma. Por defecto se
   * traducen text, textarea y richtext; usa `false` para textos que no cambian (un nombre) o
   * `true` para, por ejemplo, un enlace distinto por idioma.
   */
  localized?: boolean
}

export interface TextField extends BaseField {
  type: 'text'
  max?: number
  placeholder?: string
}
export interface TextareaField extends BaseField {
  type: 'textarea'
  max?: number
  rows?: number
  placeholder?: string
}
export interface RichTextField extends BaseField {
  type: 'richtext'
}
export interface NumberField extends BaseField {
  type: 'number'
  min?: number
  max?: number
  step?: number
}
export interface BooleanField extends BaseField {
  type: 'boolean'
}
export interface DateField extends BaseField {
  type: 'date'
}
export interface UrlField extends BaseField {
  type: 'url'
  placeholder?: string
}
export interface SelectField<O extends string = string> extends BaseField {
  type: 'select'
  options: readonly O[] | Readonly<Record<O, string>>
}
export interface ImageField extends BaseField {
  type: 'image'
}
export interface ListField<F extends Fields = Fields> extends BaseField {
  type: 'list'
  fields: F
  /** Campo de cada ítem que se muestra como título en el panel. */
  itemLabel?: keyof F & string
  min?: number
  max?: number
}

export type Field =
  | TextField
  | TextareaField
  | RichTextField
  | NumberField
  | BooleanField
  | DateField
  | UrlField
  | SelectField
  | ImageField
  | ListField

export type Fields = Record<string, Field>

/** Lo que guarda un campo de imagen. */
export interface ImageValue {
  /** URL absoluta lista para usar en un <img>. */
  url: string
  /** Clave del archivo en el bucket. */
  key: string
  alt: string
  width: number | null
  height: number | null
}

// ---------------------------------------------------------------------------
// Constructores con inferencia de tipos: f.text({ label: 'Título' })
// ---------------------------------------------------------------------------

type Opts<T extends Field> = Omit<T, 'type'>

export const f = {
  text: (o: Opts<TextField>): TextField => ({ type: 'text', ...o }),
  textarea: (o: Opts<TextareaField>): TextareaField => ({ type: 'textarea', ...o }),
  richtext: (o: Opts<RichTextField>): RichTextField => ({ type: 'richtext', ...o }),
  number: (o: Opts<NumberField>): NumberField => ({ type: 'number', ...o }),
  boolean: (o: Opts<BooleanField>): BooleanField => ({ type: 'boolean', ...o }),
  date: (o: Opts<DateField>): DateField => ({ type: 'date', ...o }),
  url: (o: Opts<UrlField>): UrlField => ({ type: 'url', ...o }),
  select: <const O extends string>(
    o: Opts<SelectField<O>>,
  ): SelectField<O> => ({ type: 'select', ...o }),
  image: (o: Opts<ImageField>): ImageField => ({ type: 'image', ...o }),
  list: <const F extends Fields>(o: Opts<ListField<F>>): ListField<F> => ({
    type: 'list',
    ...o,
  }),
}

// ---------------------------------------------------------------------------
// Colecciones
// ---------------------------------------------------------------------------

interface BaseCollection<F extends Fields> {
  label: string
  /** Descripción corta que ve la persona editora. */
  description?: string
  fields: F
}

/** Una sola entrada: la portada, "Sobre mí", los datos de contacto… */
export interface SingleCollection<F extends Fields = Fields> extends BaseCollection<F> {
  type: 'single'
}

/** Varias entradas del mismo tipo: servicios, proyectos, artículos… */
export interface ListCollection<F extends Fields = Fields> extends BaseCollection<F> {
  type: 'list'
  /** Nombre en singular para los botones ("Nuevo servicio"). */
  singular: string
  /** Campo de texto que da el título de cada entrada y su slug. */
  titleField: keyof F & string
}

export type Collection = SingleCollection | ListCollection

export interface AtrilConfig {
  site: {
    name: string
    /** URL pública del sitio, para el botón "Ver sitio". */
    url?: string
  }
  /**
   * Idiomas del contenido, si son varios: `['en', 'es']`. El primero es el principal (el que se
   * exige para publicar y el que se muestra si falta una traducción).
   */
  locales?: readonly string[]
  collections: Record<string, Collection>
}

export function defineConfig<const C extends AtrilConfig>(config: C): C {
  return config
}

/** Días que lo eliminado pasa en la papelera antes de borrarse para siempre. */
export const TRASH_DAYS = 30

// ---------------------------------------------------------------------------
// Tipos del contenido que recibe el sitio
// ---------------------------------------------------------------------------

type SelectValue<S> =
  S extends SelectField<infer O>
    ? S['options'] extends readonly (infer V)[]
      ? V
      : O
    : never

export type FieldValue<T extends Field> = T extends TextField | TextareaField | UrlField
  ? string
  : T extends RichTextField
    ? string // HTML saneado
    : T extends NumberField
      ? number | null
      : T extends BooleanField
        ? boolean
        : T extends DateField
          ? string | null // AAAA-MM-DD
          : T extends SelectField
            ? SelectValue<T> | null
            : T extends ImageField
              ? ImageValue | null
              : T extends ListField<infer F>
                ? Array<ContentOf<F>>
                : never

export type ContentOf<F extends Fields> = { [K in keyof F]: FieldValue<F[K]> }

export interface Entry<D> {
  slug: string
  /** El idioma del contenido, si el sitio tiene varios. */
  locale?: string
  data: D
  publishedAt: string | null
  updatedAt: string
}

/** Dirección antigua de una entrada publicada: `/servicios/from` debe ir a `/servicios/to`. */
export interface Redirect {
  collection: string
  from: string
  to: string
}

/** Contenido de una colección: `Content<typeof config, 'servicios'>`. */
export type Content<
  C extends AtrilConfig,
  K extends keyof C['collections'],
> = ContentOf<C['collections'][K]['fields']>
