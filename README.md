<div align="center">

# Atril

**A tiny headless CMS that lets your clients edit their own website.**
Runs entirely on Cloudflare's free tier. Editable from a friendly panel, or from Claude and ChatGPT.

[![npm version](https://img.shields.io/npm/v/atril-cms?color=2f6b4f)](https://www.npmjs.com/package/atril-cms)
[![license](https://img.shields.io/npm/l/atril-cms?color=2f6b4f)](LICENSE)
[![node](https://img.shields.io/node/v/atril-cms?color=2f6b4f)](package.json)
[![Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f38020)](https://workers.cloudflare.com)

[Quick start](#quick-start) · [Schema](#define-what-can-be-edited) · [Reading content](#use-the-content-in-your-site) · [Deploy](#deploy-to-cloudflare) · [AI assistants](#edit-with-claude-or-chatgpt) · [Extensions](#extensions)

</div>

---

You build the website the way you like (Astro, Nuxt, Next, anything). Atril gives the owner a
simple panel to change texts, photos and prices and hit **Publish**. No Git, no Markdown, no
calls to you for every typo.

> [!NOTE]
> The editing panel is in **Spanish** for now. The code, API and this documentation are in English.

## Features

- **Schema in one file.** Describe what can be edited in `atril.config.ts`; the panel builds
  the forms from it. No migrations when it changes.
- **Made for non-technical people.** Plain-language errors, clear *Draft / Published / Unpublished
  changes* states, version history with one-click restore, trash with 30-day recovery, and
  autosave that survives a closed tab.
- **Photos just work.** Images are resized in the browser before upload (a 10 MB phone photo
  becomes ~300 KB), with a reusable gallery and required alt text.
- **Edit with AI.** A built-in [MCP](https://modelcontextprotocol.io) server lets the owner
  connect Claude or ChatGPT with OAuth. Assistants save drafts by default and can only publish
  with explicit permission.
- **Multilingual content.** Declare `locales: ['en', 'es']` and texts get one version per
  language, with a language switcher in the panel and fallback to the main language.
- **Typed client.** `atril-cms/client` infers your content types from the schema.
- **Static-site friendly.** Triggers a deploy hook on publish, and keeps 301s when a slug changes.
- **Extensible.** Add custom API routes, panel pages and tables per site without forking.
- **Cheap to run.** One Cloudflare Worker with D1 (SQLite), R2 (images) and KV. A small site fits
  comfortably in the free plan.

## Quick start

Requirements: Node.js 22.18+, [pnpm](https://pnpm.io) and a free Cloudflare account.

Inside your website project, create a folder for the CMS:

```sh
mkdir cms && cd cms
pnpm init
pnpm add atril-cms
pnpm atril init
```

This creates `atril.config.ts` (what can be edited) and `wrangler.jsonc` (Cloudflare settings).
If pnpm warns about ignored builds, run `pnpm approve-builds` and allow `esbuild` and `workerd`.

Create your user and start the panel:

```sh
pnpm atril user --email you@example.com --name "Your Name"   # prints a password
pnpm dev                                                    # http://localhost:8787
```

## Define what can be edited

Everything lives in `atril.config.ts`:

```ts
import { defineConfig, f } from 'atril-cms'

export default defineConfig({
  site: { name: 'Rojas Studio' },
  collections: {
    home: {
      type: 'single', // one page
      label: 'Portada',
      fields: {
        title: f.text({ label: 'Título', required: true, max: 70 }),
        photo: f.image({ label: 'Foto principal' }),
      },
    },
    services: {
      type: 'list', // many entries, sortable by drag and drop
      label: 'Servicios',
      singular: 'servicio',
      titleField: 'name',
      fields: {
        name: f.text({ label: 'Nombre', required: true }),
        price: f.number({ label: 'Precio', min: 0 }),
        details: f.richtext({ label: 'Descripción' }),
      },
    },
  },
})
```

Labels and help texts are what the editor sees in the panel, so write them in their language.

### Field types

| Field | Use it for | Your site receives |
|---|---|---|
| `f.text` | A single line | `string` |
| `f.textarea` | Several lines | `string` |
| `f.richtext` | Bold, headings, lists, links | sanitized HTML `string` |
| `f.number` | Numbers and prices | `number \| null` |
| `f.boolean` | Yes / no | `boolean` |
| `f.date` | Dates | `"YYYY-MM-DD" \| null` |
| `f.url` | Links | `string` |
| `f.select` | One option from a list | the chosen option `\| null` |
| `f.image` | Photos, with required alt text | `{ url, alt, width, height } \| null` |
| `f.list` | Repeating groups (steps, FAQs) | array of objects |

Every field accepts `required` (needed to publish) and `help` (a hint below the field).

> [!WARNING]
> Renaming a field is treated as removing it and adding a new one. The old content stays in the
> history but disappears from the entry on the next save.

### Multiple languages

Add `locales` to the config. The first one is the main language:

```ts
export default defineConfig({
  site: { name: 'Kevin Castillo' },
  locales: ['en', 'es'],
  collections: { /* … */ },
})
```

- `text`, `textarea` and `richtext` fields get one version per language. Everything else (numbers,
  links, images…) is shared. Override it per field with `localized: false` (a name that never
  changes) or `localized: true` (a different link per language).
- Only the main language is required to publish. A missing translation falls back to the main
  language, and the panel flags it as untranslated.
- The panel shows an **EN / ES** switcher on every entry; AI assistants are told to keep
  translations in sync.
- Seed files take translated values as `{ en: '…', es: '…' }`.

You can add `locales` to an existing site: current texts become the main language.

## Use the content in your site

Install Atril in the site too, to get the typed client:

```sh
pnpm add -D atril-cms
```

```ts
import { createClient } from 'atril-cms/client'
import type config from '../cms/atril.config'

const cms = createClient<typeof config>({ url: 'https://cms.example.com' })

const home = await cms.get('home')              // home.data.title is a string
const services = await cms.list('services')     // in the order chosen in the panel
const service = await cms.entry('services', 'pruning')

// Multilingual sites: pick a language (defaults to the main one)
const es = createClient<typeof config>({ url: 'https://cms.example.com', locale: 'es' })
const homeEs = await cms.withLocale('es').get('home')
```

| Method | Returns |
|---|---|
| `get(collection)` | The published `single` entry, or `null` |
| `list(collection)` | Published entries of a `list` collection, in panel order |
| `entry(collection, slug)` | One entry, or `null`. Old slugs return the entry with its current slug, so you can 301 |
| `redirects()` | Old slugs, to generate redirects at build time |
| `withLocale(locale)` | The same client in another language |

Prefer plain HTTP? The public API only returns published content:

```
GET /api/content/home               → { slug, data, publishedAt, updatedAt }
GET /api/content/services           → [{ slug, data, … }, …]
GET /api/content/services/pruning   → one entry, or 404
GET /api/content/_redirects         → [{ collection, from, to }, …]
GET /api/content/home?locale=es     → translated fields in Spanish (main language if missing)
```

Full Astro and Nuxt examples, including redirects and draft previews, are in
[examples/frameworks.md](https://github.com/KevinCastle/atril-cms/blob/main/examples/frameworks.md).

## Deploy to Cloudflare

```sh
pnpm atril wrangler login
pnpm atril wrangler d1 create my-site-cms           # copy the database_id into wrangler.jsonc
pnpm atril wrangler r2 bucket create my-site-media
pnpm atril wrangler kv namespace create OAUTH_KV    # copy the id into wrangler.jsonc
pnpm run deploy
pnpm atril user --email client@example.com --name "Ana" --remote
```

> [!TIP]
> Use `pnpm run deploy`, not `pnpm deploy`: the latter is a built-in pnpm command.

You can then add a custom domain such as `cms.clientsite.com` under
*Workers → your worker → Settings → Domains & Routes*.

**Static sites** (Astro, Eleventy…): create a deploy hook in your host and store it in Atril, so
the site rebuilds every time someone publishes:

```sh
pnpm atril wrangler secret put DEPLOY_HOOK_URL
```

<details>
<summary>All settings</summary>

| Secret (`pnpm atril wrangler secret put …`) | Purpose |
|---|---|
| `DEPLOY_HOOK_URL` | Called with `POST` on publish, unpublish, delete and reorder. |
| `PREVIEW_SECRET` | Lets `?preview=<secret>` return drafts. |
| `READ_TOKEN` | Requires `Authorization: Bearer <token>` to read the public API. |

In `wrangler.jsonc`, the `ALLOWED_ORIGINS` variable limits which domains can read the API from a browser.

</details>

## Edit with Claude or ChatGPT

The site owner can ask their assistant *"change the opening hours to 9 to 6"* or *"add a pruning
service with this text"*, and the change shows up in the panel.

1. In Claude: *Customize → Connectors → Add custom connector*. In ChatGPT: the equivalent option
   for custom connectors.
2. Paste the address shown in the panel under *Mi cuenta* (it ends in `/mcp`).
3. Atril opens: sign in and grant access. Publishing is a separate permission, off by default.

Assistants go through the same validation and version checks as the panel, and the history shows
who did what ("Ana via Claude"). They cannot delete content, upload photos or manage accounts.

## CLI

Run inside your `cms/` folder with `pnpm atril <command>`.

| Command | Description |
|---|---|
| `init [name]` | Scaffold the CMS folder. |
| `dev [--port 8787]` | Run the panel and API locally. |
| `deploy` | Build the panel, migrate the database and deploy the Worker. |
| `user --email … --name … [--password …] [--remote]` | Create a user or reset their password. |
| `seed <file> [--remote]` | Load initial content into an empty database. |
| `migrate [--remote]` | Apply database migrations. |
| `wrangler …` | Run any Wrangler command with the bundled version. |

Atril generates a `.atril/` folder (built panel, merged migrations). Keep it out of Git.

**Updating:** `pnpm update atril-cms`, then `pnpm run deploy`. New migrations apply automatically.

## Extensions

When a client needs more than content (bookings, a quote builder, a planner), add it to their
`cms/` folder without touching Atril:

```
cms/
├── extensions/api.ts     custom routes under /api/admin/<name> (login required)
├── extensions/panel.ts   custom panel pages and menu links
└── migrations/           custom tables (use high numbers, e.g. 0100_bookings.sql)
```

```ts
// extensions/api.ts
import { Hono, defineApi, type AppEnv } from 'atril-cms/worker'

const bookings = new Hono<AppEnv>()
bookings.get('/', async (c) => c.json(await c.env.DB.prepare('SELECT * FROM bookings').all()))

export default defineApi({ admin: { bookings } })
```

```ts
// extensions/panel.ts
import { definePanel } from 'atril-cms/admin'

export default definePanel({
  nav: [{ title: 'Trabajo', links: [{ label: 'Reservas', to: '/bookings' }] }],
  routes: [{ path: '/bookings', component: () => import('./BookingsView.vue') }],
})
```

- `atril-cms/worker` exports `Hono`, `HTTPException`, `z` (Zod), `id()`, `now()` and the
  `AppEnv`, `Env` and `User` types. Inside a route, `c.get('user')` is the signed-in user.
- `atril-cms/admin` exports `api`, `toast`, `session`, `timeAgo` and `uploadImage`. Pages can use
  the panel's CSS classes (`.page`, `.card`, `.btn`, `.field`).
- Install `vue` and `vue-router` as dev dependencies so your editor understands `.vue` files.
- Custom routes are only available to the panel, not to AI assistants.

Real-world example: a [garden planner](https://github.com/KevinCastle/carolina-ceron/tree/main/cms/extensions)
built as an extension.

## Security

- Passwords hashed with PBKDF2-SHA256; `HttpOnly`, `Secure`, `SameSite=Lax` session cookies, and
  only token hashes stored.
- Login throttling after repeated failures, and CSRF protection on the panel API.
- Rich text sanitized server-side with an allowlist; SVG uploads rejected.
- AI assistants connect through OAuth 2.1 with PKCE. Each one can be disconnected from the panel,
  and idle ones are disconnected after 60 days.

## FAQ

<details>
<summary><strong>Does it cost anything?</strong></summary>

For a small site, usually not: Workers, D1, R2 and KV all have free tiers that a typical
portfolio or small business site stays well within. Check
[Cloudflare's pricing](https://developers.cloudflare.com/workers/platform/pricing/) for the
current limits, and set up a billing alert if your account has a payment method.

</details>

<details>
<summary><strong>Can I use it with any framework?</strong></summary>

Yes. Atril only serves JSON. Static sites rebuild through a deploy hook; server-rendered sites
always read the latest published content.

</details>

<details>
<summary><strong>How do I reset a client's password?</strong></summary>

`pnpm atril user --email … --name … --remote`. Password reset by email is not built in yet.

</details>

<details>
<summary><strong>Is the panel available in English?</strong></summary>

Not yet. It is written in Spanish for now.

</details>

## Roadmap

- Password reset by email
- Draft preview button in the panel
- Cleanup of unused images
- English panel

## Contributing

```sh
git clone https://github.com/KevinCastle/atril-cms && cd atril-cms
pnpm install
cp .dev.vars.example .dev.vars
pnpm user:create --email you@example.com --name "Your Name"
pnpm dev
```

To try a change in a real site, run `pnpm pack` here and `pnpm add /path/to/atril-cms-x.y.z.tgz`
in the site's `cms/` folder.

Pushing a `vX.Y.Z` tag that matches `package.json` makes GitHub Actions stage the release on npm, where a maintainer approves it.

## License

[MIT](LICENSE) © Kevin Castillo
