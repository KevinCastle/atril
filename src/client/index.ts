/**
 * Cliente para leer el contenido desde el sitio. Sin dependencias: funciona en
 * Nuxt, Astro, Next, SvelteKit, un Worker o el navegador.
 *
 *   import type config from '../cms/atril.config'
 *   import { createClient } from '../cms/src/client'
 *
 *   const cms = createClient<typeof config>({ url: 'https://cms.misitio.cl' })
 *   const portada = await cms.get('portada')          // Entry<{ titulo: string, … }>
 *   const servicios = await cms.list('servicios')      // Entry<…>[] en el orden del panel
 *   const uno = await cms.entry('servicios', 'riego')  // Entry<…> | null
 *
 * Con varios idiomas (locales en atril.config.ts), cada campo traducido llega en el idioma pedido:
 *
 *   const es = createClient<typeof config>({ url, locale: 'es' })   // o cms.withLocale('es')
 */
import type { AtrilConfig, Content, Entry, Redirect } from '../shared/config.ts'

export type { Content, Entry, ImageValue, Redirect } from '../shared/config.ts'

type CollectionsOf<C extends AtrilConfig, T extends 'single' | 'list'> = {
  [K in keyof C['collections']]: C['collections'][K]['type'] extends T ? K : never
}[keyof C['collections']] &
  string

/** Los idiomas declarados en el esquema (`locales`), o string si no declara ninguno. */
export type LocaleOf<C extends AtrilConfig> = C['locales'] extends readonly (infer L extends string)[] ? L : string

export interface ClientOptions<L extends string = string> {
  /** URL del CMS, sin barra final. */
  url: string
  /** Idioma del contenido, si el sitio tiene varios. Sin él, llega el idioma principal. */
  locale?: L
  /** Si el CMS tiene READ_TOKEN. */
  token?: string
  /** PREVIEW_SECRET, para mostrar borradores en una vista previa. */
  preview?: string
  /** Para pasar opciones de caché propias del framework (Next: { next: { revalidate } }). */
  fetchOptions?: RequestInit
  fetch?: typeof fetch
}

export class AtrilError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

export function createClient<C extends AtrilConfig>(options: ClientOptions<LocaleOf<C>>) {
  const base = options.url.replace(/\/+$/, '')
  const doFetch = options.fetch ?? fetch

  async function request<T>(path: string): Promise<T | null> {
    const url = new URL(`${base}/api/content/${path}`)
    if (options.locale) url.searchParams.set('locale', options.locale)
    if (options.preview) url.searchParams.set('preview', options.preview)
    const res = await doFetch(url, {
      ...options.fetchOptions,
      headers: {
        ...(options.fetchOptions?.headers as Record<string, string> | undefined),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
    })
    if (res.status === 404) return null
    if (!res.ok) throw new AtrilError(`Atril respondió ${res.status} en ${path}`, res.status)
    return (await res.json()) as T
  }

  return {
    /** Una página única (type: 'single'). null si nunca se publicó. */
    get: <K extends CollectionsOf<C, 'single'>>(collection: K) =>
      request<Entry<Content<C, K>>>(encodeURIComponent(collection)),

    /** Todas las entradas publicadas de una sección, en el orden del panel. */
    list: async <K extends CollectionsOf<C, 'list'>>(collection: K) =>
      (await request<Entry<Content<C, K>>[]>(encodeURIComponent(collection))) ?? [],

    /**
     * Una entrada por su slug. null si no existe o no está publicada. Si el slug es una dirección
     * antigua, devuelve la entrada con su slug actual: compáralo para redirigir con 301.
     */
    entry: <K extends CollectionsOf<C, 'list'>>(collection: K, slug: string) =>
      request<Entry<Content<C, K>>>(`${encodeURIComponent(collection)}/${encodeURIComponent(slug)}`),

    /** Direcciones antiguas de entradas publicadas, para generar redirecciones 301 al compilar. */
    redirects: async () => (await request<Redirect[]>('_redirects')) ?? [],

    /** El mismo cliente, en otro idioma: `cms.withLocale('es').get('portada')`. */
    withLocale: (locale: LocaleOf<C>) => createClient<C>({ ...options, locale }),
  }
}
