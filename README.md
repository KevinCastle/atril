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
                          └───────┬──────────────────────┘   deploy hook   │
                                  │ al publicar ───────────────────────────┘
                              D1 (SQL)
```

## Qué tomamos de Hollware y qué no

[Hollware](https://github.com/hollware/hollware) resuelve un problema más grande: que agentes de IA
escriban y publiquen por MCP, con contratos de calidad, revisiones, roles, multi-sitio,
multi-idioma, búsqueda semántica y analítica (11 paquetes, 40 migraciones). Atril se queda con
las ideas que sirven para *una persona no técnica editando su sitio* y descarta el resto.

| Idea de Hollware | En Atril |
|---|---|
| Esquema por colección que valida cada escritura | ✅ Definido en `atril.config.ts`, con tipos inferidos para el sitio |
| Un error impide publicar, no guardar | ✅ Los borradores se guardan incompletos; publicar exige lo obligatorio |
| Errores con instrucción de cómo arreglarlos | ✅ Mensajes en español simple, junto al campo |
| Historial append-only | ✅ Simplificado: últimas 50 versiones por entrada, restaurables |
| Conflicto en vez de pisar trabajo ajeno | ✅ Control de versión optimista (409 con mensaje claro) |
| Borrador separado de lo publicado | ✅ Dos columnas: `draft` y `published` |
| Aviso al sitio al publicar | ✅ Deploy hook (Pages, Vercel, Netlify) |
| Todo en Cloudflare, en tu cuenta | ✅ Worker + D1 + R2 |
| Markdown como fuente de verdad | ❌ JSON. Una persona no técnica no escribe Markdown; los formularios sí |
| Agentes por MCP, OAuth, tokens con scopes | ❌ Fuera. Se puede agregar después sobre la misma API |
| Passkeys / Google / Microsoft | ❌ Correo + contraseña (PBKDF2), con freno a fuerza bruta |
| Roles, invitaciones, revisión de diffs | ❌ Todas las personas del panel pueden publicar |
| Multi-idioma, multi-sitio, búsqueda, analítica | ❌ Un despliegue por sitio |

## Puesta en marcha (local)

Requisitos: Node 22.18+ y pnpm.

```sh
pnpm install
cp .dev.vars.example .dev.vars
pnpm db:migrate:local
pnpm user:create --email tu@correo.cl --name "Tu nombre"   # muestra una contraseña
pnpm dev                                                     # http://localhost:8787
```

Para trabajar en el panel con recarga en caliente: `pnpm dev` en una terminal y `pnpm dev:admin`
en otra (http://localhost:5173, reenvía la API al Worker).

## Despliegue en Cloudflare

```sh
npx wrangler login
npx wrangler d1 create atril            # copia el database_id en wrangler.jsonc
npx wrangler r2 bucket create atril-media
pnpm run deploy                           # compila el panel, migra D1 y publica el Worker
pnpm user:create --email clienta@correo.cl --name "Ana" --remote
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
```

O con el cliente tipado (`src/client`), que infiere los tipos del esquema:

```ts
import type config from './atril.config'
import { createClient } from './client'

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
  imagen (texto alternativo) antes de publicar.
- Historial con "Volver a esta versión".
- Aviso al salir con cambios sin guardar; `Ctrl/Cmd + S` guarda.
- Funciona en el celular (barra fija de Guardar / Publicar).

## Seguridad

- Contraseñas con PBKDF2-SHA256 (100.000 iteraciones). Sesiones en cookie `HttpOnly`, `Secure`,
  `SameSite=Lax`; en la base solo se guarda el hash del token.
- 8 intentos fallidos por correo en 15 minutos bloquean el inicio de sesión ese rato.
- La API del panel rechaza peticiones de otro origen (CSRF).
- El HTML del texto enriquecido se sanea en el servidor con una lista blanca de etiquetas.
- Solo se aceptan imágenes JPG, PNG, WebP, AVIF y GIF (no SVG, que puede llevar scripts).
- Cambiar la contraseña cierra las otras sesiones.

## Limitaciones conocidas y siguientes pasos

- **Recuperar contraseña**: hoy la reseteas tú con `pnpm user:create ... --remote`. Siguiente
  paso natural: enlace mágico por correo (Resend, o Cloudflare Email Workers).
- **Reordenar dispara un rebuild por clic** en sitios estáticos. Si molesta, se agrupan con una
  Queue o un Durable Object con alarma.
- **Archivos huérfanos**: las imágenes que nadie usa quedan en R2. Se puede agregar una limpieza.
- **Vista previa en vivo** dentro del panel: hoy existe `?preview=`, falta un botón que abra el
  sitio en modo borrador.
- **Agentes**: si más adelante quieres que Claude edite contenido, basta un endpoint MCP sobre
  las mismas operaciones de `/api/admin` (con un token aparte).

## Estructura

```
atril.config.ts          Esquema del sitio (lo único que cambia entre clientes)
migrations/              Esquema de D1
src/shared/              Tipos del esquema, validación, hash de contraseñas
src/worker/              API (Hono): panel, pública, medios, sesiones
src/admin/               Panel (Vue 3 + Tiptap), se sirve como assets del Worker
src/client/              Cliente para el sitio, sin dependencias
scripts/create-user.ts   Crear usuarios / resetear contraseñas
```
