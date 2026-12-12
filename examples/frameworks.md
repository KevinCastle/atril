# Using Atril from your site

Install Atril in your site to get the typed client:

```sh
pnpm add -D atril-cms
```

These examples assume the CMS lives in a `cms/` folder inside the same project, and that the
schema has a `home` page and a `services` list.

## Astro (static, rebuilds on publish)

```astro
---
// src/pages/index.astro
import { createClient } from 'atril-cms/client'
import type config from '../../cms/atril.config'

const cms = createClient<typeof config>({ url: import.meta.env.ATRIL_URL })
const home = await cms.get('home')
const services = await cms.list('services')
---
<h1>{home?.data.title}</h1>

{home?.data.photo && (
  <img
    src={home.data.photo.url}
    alt={home.data.photo.alt}
    width={home.data.photo.width}
    height={home.data.photo.height}
  />
)}

{services.map((s) => (
  <article>
    <h2><a href={`/services/${s.slug}`}>{s.data.name}</a></h2>
    {s.data.price && <p>From ${s.data.price.toLocaleString()}</p>}
  </article>
))}
```

```astro
---
// src/pages/services/[slug].astro
import { createClient } from 'atril-cms/client'
import type config from '../../../cms/atril.config'

export async function getStaticPaths() {
  const cms = createClient<typeof config>({ url: import.meta.env.ATRIL_URL })
  const services = await cms.list('services')
  return services.map((s) => ({ params: { slug: s.slug }, props: { s } }))
}
const { s } = Astro.props
---
<h1>{s.data.name}</h1>
<!-- Rich text is already sanitized by the CMS -->
<div set:html={s.data.details} />
```

To rebuild on publish with Cloudflare Pages, create a hook under *Settings → Builds → Deploy
hooks* and store it in the CMS:

```sh
pnpm atril wrangler secret put DEPLOY_HOOK_URL
```

Every publish triggers a rebuild (usually 1–2 minutes).

## Nuxt (SSR, changes show up instantly)

```ts
// composables/cms.ts
import { createClient } from 'atril-cms/client'
import type config from '~/cms/atril.config'

export const cms = createClient<typeof config>({ url: useRuntimeConfig().public.atrilUrl })
```

```vue
<script setup lang="ts">
const { data: home } = await useAsyncData('home', () => cms.get('home'))
</script>

<template>
  <h1>{{ home?.data.title }}</h1>
</template>
```

With SSR there is no need for a deploy hook: every visit reads the latest published content.

## Keeping old links working when a slug changes

When someone changes the URL of a published entry, Atril remembers the old one.

**Astro (static):** generate redirects at build time.

```ts
// astro.config.ts
import { defineConfig } from 'astro/config'
import { createClient } from 'atril-cms/client'

const cms = createClient({ url: process.env.ATRIL_URL! })
const paths: Record<string, string> = { services: '/services', projects: '/projects' }

export default defineConfig({
  redirects: Object.fromEntries(
    (await cms.redirects()).map((r) => [`${paths[r.collection]}/${r.from}`, `${paths[r.collection]}/${r.to}`]),
  ),
})
```

**Nuxt (SSR):** `cms.entry()` with an old slug returns the entry with its current slug.

```ts
const { data: s } = await useAsyncData(() => cms.entry('services', route.params.slug as string))
if (s.value && s.value.slug !== route.params.slug)
  await navigateTo(`/services/${s.value.slug}`, { redirectCode: 301 })
```

## Draft previews

```ts
const cms = createClient<typeof config>({ url, preview: process.env.ATRIL_PREVIEW_SECRET })
```

Only use this in a preview environment (for example, a `preview` branch on Pages), never on the
public site: with that secret, all unpublished content is visible.
