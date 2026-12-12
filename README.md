# Atril

CMS headless mínimo para sitios hechos a medida. Tú defines qué se puede editar en un archivo;
la persona dueña del sitio entra a un panel, edita con formularios y aprieta **Publicar**.
Sin Git, sin Markdown, sin PRs.

Corre entero en Cloudflare (Worker + D1 + R2), en la cuenta tuya o del cliente. Para un sitio
chico entra holgado en el plan gratuito.

```
┌──────────────┐  edita   ┌──────────────────────────────┐   lee    ┌──────────────┐
│ Dueña del    │ ───────▶ │  Worker "atril"              │ ◀─────── │ Sitio        │
│ sitio (panel)│          │  /         panel (Vue)       │  JSON    │ (Astro, Nuxt,│
└──────────────┘          │  /api/admin  API del panel   │          │  Next, …)    │
                          │  /api/content API pública    │          └──────▲───────┘
                          │  /media     imágenes (R2)    │                 │
┌──────────────┐  MCP     │  /mcp       asistentes (IA)  │                 │
│ Claude,      │ ───────▶ │  /authorize permiso (OAuth)  │                 │
│ ChatGPT…     │          └───────┬──────────────────────┘   deploy hook   │
└──────────────┘                  │                                        │
                                  │ al publicar ───────────────────────────┘
                           D1 (SQL) + KV
```

## Usarlo en un sitio

Atril se instala como paquete dentro del proyecto del sitio, en una carpeta `cms/`. Esa carpeta
solo tiene lo propio del sitio: `atril.config.ts` (qué se edita) y `wrangler.jsonc` (nombres de
Cloudflare). El panel, la API y las migraciones vienen del paquete.

Requisitos: Node 22.18+ y pnpm.

```sh
mkdir cms && cd cms
pnpm init
pnpm add atril-cms
pnpm atril init                                         # atril.config.ts, wrangler.jsonc, .gitignore…
pnpm atril user --email tu@correo.cl --name "Tu nombre"   # muestra una contraseña
pnpm dev                                                # http://localhost:8787
```

Si pnpm avisa de builds ignorados, aprueba `esbuild` y `workerd` (`pnpm approve-builds`).

| Comando | Qué hace |
|---|---|
| `atril init [nombre]` | Prepara la carpeta. El nombre (por defecto `<proyecto>-cms`) se usa para el Worker, D1 y R2. |
| `atril dev [--port 8787]` | Panel y API en local. Migra la base local antes de partir. |
| `atril deploy` | Compila el panel, migra D1 y publica el Worker. |
| `atril user --email … --name … [--remote]` | Crea una persona o le cambia la contraseña. |
| `atril seed contenido.ts [--remote]` | Carga contenido inicial, ya publicado, si la base está vacía. El archivo exporta `{ coleccion: datos }`: un objeto por página única y un arreglo por lista. Útil para pasar al panel lo que el sitio ya tenía. |
| `atril migrate [--remote]` | Aplica las migraciones de la base. |
| `atril wrangler …` | El wrangler que trae Atril: `atril wrangler secret put DEPLOY_HOOK_URL`, `atril wrangler tail`… |

`atril` arma una carpeta `.atril/` (panel compilado, migraciones juntas): no va a git.

**Actualizar Atril** en un sitio: `pnpm update atril-cms` y `pnpm run deploy` (con `run`: `pnpm deploy`
es otro comando de pnpm). Las migraciones nuevas
se aplican solas.

### Extensiones: funciones propias de un sitio

Cuando un sitio necesita algo que no es contenido (un planificador, reservas, un cotizador), va
en su carpeta `cms/` sin tocar Atril. Hay tres piezas, todas opcionales:

```
cms/
  extensions/api.ts      Rutas propias, bajo /api/admin/<nombre> (exigen sesión del panel)
  extensions/panel.ts    Páginas propias del panel y sus enlaces en el menú
  migrations/            Tablas propias (0100_reservas.sql…), se aplican junto a las de Atril
```

```ts
// extensions/api.ts
import { Hono, defineApi, type AppEnv } from 'atril-cms/worker'

const reservas = new Hono<AppEnv>()
reservas.get('/', async (c) => c.json(await c.env.DB.prepare('SELECT * FROM reservas').all()))

export default defineApi({ admin: { reservas } })
```

```ts
// extensions/panel.ts
import { definePanel } from 'atril-cms/admin'

export default definePanel({
  nav: [{ title: 'Trabajo', links: [{ label: 'Reservas', to: '/reservas' }] }],
  routes: [{ path: '/reservas', component: () => import('./ReservasView.vue') }],
})
```

- `atril-cms/worker` trae `Hono`, `HTTPException`, `z` (zod), `id()`, `now()` y los tipos (`AppEnv`,
  `Env`, `User`). En una ruta, `c.get('user')` es la persona con sesión y `c.env` tiene `DB` y `MEDIA`.
- `atril-cms/admin` trae `api` (pide a `/api/admin/...` con la sesión), `toast`, `session`, `timeAgo`
  y `uploadImage`. Las vistas usan las clases del panel (`.page`, `.card`, `.btn`, `.field`…).
- Las vistas `.vue` necesitan `vue` y `vue-router` como dependencias de desarrollo del sitio, solo
  para el editor (`pnpm add -D vue vue-router`); el panel usa los de Atril.
- Las migraciones del sitio no pueden llamarse igual que las de Atril. Usa números altos.
- Las rutas propias no se exponen a los asistentes (MCP); solo al panel.

El CMS de [carolina-ceron](https://github.com/KevinCastle/carolina-ceron/tree/main/cms) tiene un
planificador de jardines hecho así.

### Producción

```sh
npx wrangler login
npx wrangler d1 create <nombre>            # copia el database_id en wrangler.jsonc
npx wrangler r2 bucket create <nombre>-media
npx wrangler kv namespace create OAUTH_KV  # copia el id en wrangler.jsonc (asistentes conectados)
pnpm run deploy
pnpm atril user --email clienta@correo.cl --name "Ana" --remote
```

Opcionales, como secretos del Worker (`npx wrangler secret put NOMBRE`):

| Secreto | Para qué |
|---|---|
| `DEPLOY_HOOK_URL` | Se llama con POST al publicar, ocultar, borrar o reordenar. Para sitios estáticos. |
| `PREVIEW_SECRET` | `GET /api/content/...?preview=<secreto>` devuelve borradores. |
| `READ_TOKEN` | La API pública exige `Authorization: Bearer <token>`. Solo útil si el sitio lee desde el servidor. |

Y en `wrangler.jsonc`, `ALLOWED_ORIGINS` limita qué dominios pueden leer la API desde el navegador.

Lo normal es ponerle un dominio propio (`cms.dominiodelcliente.cl`) en *Workers → Settings →
Domains & Routes*.

## Definir qué se puede editar

Todo está en `atril.config.ts`. Hay dos tipos de colección:

- `single`: una sola página (portada, sobre mí, contacto).
- `list`: varias entradas del mismo tipo (servicios, proyectos, artículos), ordenables
  arrastrando en el panel. `titleField` da el título y el slug.

Campos disponibles:

| Constructor | Valor que recibe el sitio |
|---|---|
| `f.text({ label, max?, placeholder? })` | `string` |
| `f.textarea({ label, max?, rows? })` | `string` (con saltos de línea) |
| `f.richtext({ label })` | `string` HTML saneado (negrita, cursiva, títulos, listas, citas, enlaces) |
| `f.number({ label, min?, max?, step? })` | `number \| null` |
| `f.boolean({ label })` | `boolean` |
| `f.date({ label })` | `"AAAA-MM-DD" \| null` |
| `f.url({ label })` | `string` |
| `f.select({ label, options })` | una de las opciones `\| null` (`options` acepta array o `{ valor: 'Etiqueta' }`) |
| `f.image({ label })` | `{ url, alt, width, height, key } \| null` |
| `f.list({ label, fields, itemLabel?, min?, max? })` | arreglo de objetos con esos campos |

Todos aceptan `required` (obligatorio para publicar) y `help` (texto de ayuda bajo el campo).

Cambiar el esquema no requiere migraciones: al guardar, cada entrada se ajusta a la forma nueva
(los campos nuevos aparecen vacíos y los eliminados se descartan). Ojo con **renombrar** un campo:
para Atril es eliminar uno y crear otro, así que ese contenido se pierde al siguiente guardado
(sigue en el historial).

## Leer el contenido desde el sitio

API pública, solo lo publicado:

```
GET /api/content/portada              → { slug, data, publishedAt, updatedAt }
GET /api/content/servicios            → [ { slug, data, … }, … ]   (en el orden del panel)
GET /api/content/servicios/riego      → { slug, data, … }  ó 404
GET /api/content/servicios/viejo      → 301 a la dirección actual, si el slug cambió tras publicar
GET /api/content/_redirects           → [ { collection, from, to }, … ]   (para generar 301 en el sitio)
```

O con el cliente tipado (`atril-cms/client`), que infiere los tipos del esquema. El sitio necesita
`atril-cms` entre sus dependencias de desarrollo (`pnpm add -D atril-cms`):

```ts
import type config from '../cms/atril.config'
import { createClient } from 'atril-cms/client'

const cms = createClient<typeof config>({ url: 'https://cms.misitio.cl' })
const portada = await cms.get('portada')       // portada.data.titulo: string
const servicios = await cms.list('servicios')  // servicios[0].data.precio: number | null
```

Ejemplos con Astro y Nuxt en [`examples/astro.md`](examples/astro.md).

## Lo que ve la persona editora

- Inicio con las páginas y secciones, y un aviso si hay cambios sin publicar.
- Formularios con contador de caracteres, ayuda por campo y errores en lenguaje simple.
- Estados claros: *Borrador · no visible*, *Publicado*, *Cambios sin publicar*.
- Las fotos se achican en el navegador antes de subirlas (máx. 2400 px, WebP), así que una foto
  de 10 MB del celular queda en ~300 KB. Galería para reutilizar imágenes. Pide describir cada
  imagen (texto alternativo) antes de publicar. En las galerías se eligen varias fotos a la vez.
- Historial que muestra qué cambió en cada versión, con "Volver a esta".
- Papelera: lo eliminado se recupera durante 30 días.
- Aviso al salir con cambios sin guardar; `Ctrl/Cmd + S` guarda. Lo no guardado queda copiado en
  el navegador, así que una sesión vencida o una pestaña cerrada no lo pierden.
- Funciona en el celular (barra fija de Guardar / Publicar).
- En *Mi cuenta*, los asistentes conectados (Claude, ChatGPT) y cómo conectar uno.

## Editar con un asistente (Claude, ChatGPT)

La persona puede pedirle a su asistente cosas como *"cambia el horario de atención a 9 a 18 h"*
o *"agrega un servicio de poda con este texto"*. Atril expone un servidor MCP en `/mcp`, protegido
con OAuth: no hay tokens que copiar ni claves de API, sirve con una cuenta normal de Claude o
de ChatGPT, y una vez conectado funciona desde el teléfono.

1. En la web de Claude: *Personalizar → Conectores → Agregar conector personalizado*. En ChatGPT:
   *Plugins → agregar uno propio* (puede requerir activar el modo desarrollador según el plan).
2. Dirección: `https://cms.dominiodelcliente.cl/mcp` (está en *Mi cuenta*, con botón Copiar).
3. Se abre la pantalla de Atril: entra con su correo y contraseña y da el permiso. Por defecto el
   asistente **solo guarda borradores**; publicar es una casilla aparte, desmarcada.

Herramientas: `describe_site` (secciones y campos), `list_entries`, `get_entry`, `create_entry`,
`save_draft` (cambia solo los campos indicados), `publish` (solo con permiso) y `list_images`.
Pasan por las mismas reglas que el panel: validación, control de versión e historial, donde queda
"Ana vía Claude". No puede eliminar, subir fotos ni tocar cuentas.

## Seguridad

- Contraseñas con PBKDF2-SHA256 (100.000 iteraciones). Sesiones en cookie `HttpOnly`, `Secure`,
  `SameSite=Lax`; en la base solo se guarda el hash del token.
- 8 intentos fallidos por correo en 15 minutos bloquean el inicio de sesión ese rato.
- La API del panel rechaza peticiones de otro origen (CSRF).
- El HTML del texto enriquecido se sanea en el servidor con una lista blanca de etiquetas.
- Solo se aceptan imágenes JPG, PNG, WebP, AVIF y GIF (no SVG, que puede llevar scripts).
- Cambiar la contraseña cierra las otras sesiones y desconecta los asistentes.
- Asistentes: OAuth 2.1 con PKCE (`@cloudflare/workers-oauth-provider`); en KV solo se guardan
  hashes de los tokens. La pantalla de permiso muestra a dónde va el acceso, no se puede incrustar
  en otra página y advierte cuando el cliente corre en el computador. Cada asistente se puede
  desconectar desde *Mi cuenta*; si no se usa en 60 días, se desconecta solo.

## Limitaciones conocidas y siguientes pasos

- **Recuperar contraseña**: hoy la reseteas tú con `pnpm atril user ... --remote`. Siguiente
  paso natural: enlace mágico por correo (Resend, o Cloudflare Email Workers).
- **Reordenar dispara un rebuild por clic** en sitios estáticos. Si molesta, se agrupan con una
  Queue o un Durable Object con alarma.
- **Archivos huérfanos**: las imágenes que nadie usa quedan en R2. Se puede agregar una limpieza.
- **Vista previa en vivo** dentro del panel: hoy existe `?preview=`, falta un botón que abra el
  sitio en modo borrador.
- **Asistentes y fotos**: hoy un asistente usa las fotos ya subidas, no puede subir nuevas.

## Desarrollar Atril

```sh
pnpm install
cp .dev.vars.example .dev.vars
pnpm user:create --email tu@correo.cl --name "Tu nombre"
pnpm dev                       # usa el atril.config.ts de ejemplo de este repo
```

Para el panel con recarga en caliente: `pnpm dev` en una terminal y `pnpm dev:admin` en otra
(http://localhost:5173, reenvía la API al Worker). Para probar un cambio en un sitio antes de
publicarlo: `pnpm pack` y `pnpm add /ruta/atril-x.y.z.tgz` en su carpeta `cms/`.

Publicar una versión: sube `version` en `package.json`, commit, `git tag vX.Y.Z`, push con
`--tags` y `npm publish`. Los sitios la toman con `pnpm update atril-cms`.

```
bin/atril.mjs            CLI (init, dev, deploy, user, seed, migrate)
atril.config.ts          Esquema de ejemplo (en un sitio, el suyo)
migrations/              Esquema de D1
src/shared/              Tipos del esquema (export "atril-cms"), validación, contraseñas
src/worker/              API (Hono): panel, pública, medios, sesiones, MCP y OAuth
src/worker/sdk.ts        Lo que usan las extensiones de la API (export "atril-cms/worker")
src/admin/               Panel (Vue 3 + Tiptap); cada sitio lo compila en .atril/admin
src/admin/sdk.ts         Lo que usan las extensiones del panel (export "atril-cms/admin")
src/client/              Cliente para el sitio, sin dependencias (export "atril-cms/client")
```

## Basado en

- [Hollware](https://github.com/hollware/hollware): el esquema que valida cada escritura, los
  errores que impiden publicar pero no guardar, el historial restaurable y el control de versión
  para no pisar trabajo ajeno.

## Licencia

MIT. Ver [LICENSE](LICENSE).
