# Usar Atril desde el sitio

El sitio vive en su propio repositorio. Copia `src/client/index.ts` y `src/shared/config.ts`
(o importa directo si el CMS está en el mismo monorepo) y, para los tipos, `atril.config.ts`.

## Astro (estático, se reconstruye al publicar)

```astro
---
// src/pages/index.astro
import { createClient } from '../lib/atril/client'
import type config from '../lib/atril/atril.config'

const cms = createClient<typeof config>({ url: import.meta.env.ATRIL_URL })
const portada = await cms.get('portada')
const servicios = await cms.list('servicios')
---
<h1>{portada?.data.titulo}</h1>
<p>{portada?.data.bajada}</p>

{portada?.data.imagen && (
  <img
    src={portada.data.imagen.url}
    alt={portada.data.imagen.alt}
    width={portada.data.imagen.width}
    height={portada.data.imagen.height}
  />
)}

{servicios.map((s) => (
  <article>
    <h2><a href={`/servicios/${s.slug}`}>{s.data.nombre}</a></h2>
    <p>{s.data.resumen}</p>
    {s.data.precio && <p>Desde ${s.data.precio.toLocaleString('es-CL')}</p>}
  </article>
))}
```

```astro
---
// src/pages/servicios/[slug].astro
export async function getStaticPaths() {
  const servicios = await cms.list('servicios')
  return servicios.map((s) => ({ params: { slug: s.slug }, props: { s } }))
}
const { s } = Astro.props
---
<h1>{s.data.nombre}</h1>
<!-- El HTML del texto enriquecido ya viene saneado por el CMS -->
<div set:html={s.data.detalle} />
```

En Cloudflare Pages: *Settings → Builds → Deploy hooks* → crea uno y guárdalo en el CMS con
`wrangler secret put DEPLOY_HOOK_URL`. Cada vez que alguien publica, el sitio se reconstruye
(1-2 minutos).

## Nuxt (SSR, cambios al instante)

```ts
// composables/cms.ts
import { createClient } from '~/lib/atril/client'
import type config from '~/lib/atril/atril.config'

export const cms = createClient<typeof config>({ url: useRuntimeConfig().public.atrilUrl })
```

```vue
<script setup lang="ts">
const { data: portada } = await useAsyncData('portada', () => cms.get('portada'))
</script>

<template>
  <h1>{{ portada?.data.titulo }}</h1>
</template>
```

Con SSR no hace falta deploy hook: cada visita lee lo último publicado.

## Enlaces viejos cuando cambia un slug

Si alguien cambia la dirección de una entrada ya publicada (Opciones avanzadas → slug), Atril
recuerda la anterior. Para que esos enlaces no den 404:

**Astro (estático):** genera las redirecciones al compilar.

```ts
// astro.config.ts
import { defineConfig } from 'astro/config'
import { createClient } from './src/lib/atril/client'

const cms = createClient({ url: process.env.ATRIL_URL! })
const rutas: Record<string, string> = { servicios: '/servicios', proyectos: '/proyectos' }

export default defineConfig({
  redirects: Object.fromEntries(
    (await cms.redirects()).map((r) => [`${rutas[r.collection]}/${r.from}`, `${rutas[r.collection]}/${r.to}`]),
  ),
})
```

**Nuxt (SSR):** `cms.entry()` con un slug antiguo devuelve la entrada con su slug nuevo.

```ts
const { data: s } = await useAsyncData(() => cms.entry('servicios', route.params.slug as string))
if (s.value && s.value.slug !== route.params.slug) await navigateTo(`/servicios/${s.value.slug}`, { redirectCode: 301 })
```

## Vista previa de borradores

```ts
const cms = createClient<typeof config>({ url, preview: process.env.ATRIL_PREVIEW_SECRET })
```

Úsalo solo en un entorno de preview (por ejemplo, la rama `preview` de Pages), nunca en el
sitio público: con ese secreto se ve todo lo que está sin publicar.
