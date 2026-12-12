#!/usr/bin/env node
/**
 * atril: lo que un proyecto necesita para tener su CMS sin copiar el código de Atril.
 *
 *   atril init [nombre]      Crea atril.config.ts, wrangler.jsonc y lo demás en esta carpeta
 *   atril dev [--port 8787]  Panel + API en local (migra la base local antes)
 *   atril deploy             Compila el panel, migra D1 y publica el Worker
 *   atril migrate [--remote] Aplica las migraciones de la base
 *   atril user --email … --name … [--password …] [--remote]
 *   atril seed <archivo> [--remote]  Carga contenido inicial (si la base está vacía)
 *   atril wrangler …         El wrangler de Atril (secretos, d1 execute, tail…)
 *
 * Extensiones opcionales del sitio: extensions/api.ts (rutas en /api/admin), extensions/panel.ts
 * (páginas y menú del panel) y migrations/ (tablas propias).
 *
 * Se corre desde la carpeta que tiene wrangler.jsonc y atril.config.ts.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CWD = process.cwd()
const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
const require = createRequire(join(PKG, 'package.json'))

const fail = (message) => {
  console.error(`\n✖ ${message}`)
  process.exit(1)
}

// ---------------------------------------------------------------------------
// Herramientas
// ---------------------------------------------------------------------------

const WRANGLER = join(dirname(require.resolve('wrangler/package.json')), 'bin', 'wrangler.js')

/** Corre wrangler en la carpeta del proyecto. Con `capture`, devuelve lo que imprime. */
function wrangler(args, { capture = false, quiet = false } = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd: CWD,
    stdio: capture || quiet ? ['inherit', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (r.status !== 0) process.exit(r.status ?? 1)
  return r.stdout
}

const d1 = (remote, args, opts) => wrangler(['d1', 'execute', 'DB', remote ? '--remote' : '--local', ...args], opts)

/** Deja la base al día antes de escribir en ella (no hace nada si ya lo está). */
const ensureMigrated = (remote) =>
  // En producción wrangler pide confirmar si hay migraciones nuevas: esa pregunta tiene que verse.
  wrangler(['d1', 'migrations', 'apply', 'DB', remote ? '--remote' : '--local'], { quiet: !remote })

/** Carga un módulo TypeScript (el esquema del proyecto, utilidades de Atril). */
let jiti
async function load(file) {
  if (!jiti) {
    const { createJiti } = await import(import.meta.resolve('jiti'))
    jiti = createJiti(import.meta.url, { moduleCache: true })
  }
  return jiti.import(file, { default: true })
}

const loadAtril = (path) => load(join(PKG, path))

function requireProject() {
  if (!existsSync(join(CWD, 'wrangler.jsonc')) || !existsSync(join(CWD, 'atril.config.ts')))
    fail('Corre este comando en la carpeta del CMS (la que tiene wrangler.jsonc y atril.config.ts), o empieza con `atril init`.')
  prepare()
}

// ---------------------------------------------------------------------------
// .atril/: lo que se arma a partir del paquete y del sitio (no va a git)
// ---------------------------------------------------------------------------

const ATRIL = join(CWD, '.atril')
const API_EXTENSION = join(CWD, 'extensions', 'api.ts')
const PANEL_EXTENSION = join(CWD, 'extensions', 'panel.ts')

function writeIfChanged(file, content) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return
  writeFileSync(file, content)
}

/**
 * - .atril/api.ts: las rutas propias del sitio (extensions/api.ts) o ninguna. wrangler.jsonc lo
 *   usa como alias de "atril-site-api".
 * - .atril/migrations: las migraciones de Atril más las del sitio (migrations/). Los nombres se
 *   conservan, porque D1 recuerda cuáles aplicó por nombre.
 */
function prepare() {
  mkdirSync(ATRIL, { recursive: true })
  writeIfChanged(
    join(ATRIL, 'api.ts'),
    existsSync(API_EXTENSION)
      ? "// Generado por atril. Las rutas propias del sitio.\nexport { default } from '../extensions/api.ts'\n"
      : '// Generado por atril. Este sitio no tiene extensions/api.ts.\nexport default {}\n',
  )

  const out = join(ATRIL, 'migrations')
  const sources = [join(PKG, 'migrations'), join(CWD, 'migrations')].filter((d) => existsSync(d))
  const files = new Map()
  for (const dir of sources)
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql'))) {
      if (files.has(name))
        fail(`Hay dos migraciones llamadas ${name} (una de Atril y otra del sitio). Cambia el nombre de la del sitio.`)
      files.set(name, join(dir, name))
    }
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out)
  for (const [name, path] of files) copyFileSync(path, join(out, name))
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

function hashDirs(dirs) {
  const hash = createHash('sha256').update(pkg.version)
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else hash.update(path).update(readFileSync(path))
    }
  }
  dirs.forEach(walk)
  return hash.digest('hex')
}

/**
 * Compila el panel en .atril/admin, con las páginas propias del sitio si tiene
 * extensions/panel.ts. Si nada cambió desde la última vez, no hace nada. Con `watch`, recompila
 * cada vez que cambia una página del sitio (para `atril dev`).
 */
async function buildPanel({ watch = false } = {}) {
  const out = join(ATRIL, 'admin')
  const stampFile = join(ATRIL, 'admin.version')
  const stamp = hashDirs([join(PKG, 'src', 'admin'), join(PKG, 'src', 'shared'), join(CWD, 'extensions')])
  const fresh = existsSync(join(out, 'index.html')) && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp
  if (fresh && !watch) return
  console.log('Compilando el panel…')
  const { build } = await import(import.meta.resolve('vite'))
  const { default: vue } = await import(import.meta.resolve('@vitejs/plugin-vue'))
  const config = {
    configFile: false,
    root: join(PKG, 'src', 'admin'),
    plugins: [vue()],
    logLevel: 'warn',
    resolve: {
      alias: {
        'atril-site-panel': existsSync(PANEL_EXTENSION) ? PANEL_EXTENSION : join(PKG, 'src', 'admin', 'no-extensions.ts'),
      },
      // Las páginas del sitio usan el mismo Vue que el panel (el del paquete).
      dedupe: ['vue', 'vue-router'],
    },
    build: { outDir: out, emptyOutDir: true, ...(watch ? { watch: {} } : {}) },
  }
  if (!watch) {
    await build(config)
    writeFileSync(stampFile, stamp)
    return
  }
  const watcher = await build(config)
  await new Promise((done, failed) => {
    let first = true
    watcher.on('event', (event) => {
      if (event.code === 'ERROR') {
        if (first) failed(event.error)
        else console.error(event.error?.message ?? event.error)
      }
      if (event.code === 'END') {
        if (!first) console.log('Panel recompilado.')
        first = false
        done()
      }
    })
  })
  writeFileSync(stampFile, stamp)
}

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

async function dev(args) {
  requireProject()
  // Con páginas propias en el panel, se recompila al editarlas.
  await buildPanel({ watch: existsSync(join(CWD, 'extensions')) })
  ensureMigrated(false)
  const child = spawn(process.execPath, [WRANGLER, 'dev', ...args], { cwd: CWD, stdio: 'inherit' })
  child.on('exit', (code) => process.exit(code ?? 0))
}

async function deploy(args) {
  requireProject()
  await buildPanel()
  wrangler(['d1', 'migrations', 'apply', 'DB', '--remote'])
  wrangler(['deploy', ...args])
}

function migrate(args) {
  requireProject()
  const { values } = parseArgs({ args, options: { remote: { type: 'boolean', default: false } } })
  wrangler(['d1', 'migrations', 'apply', 'DB', values.remote ? '--remote' : '--local'])
}

const sql = (s) => `'${String(s).replaceAll("'", "''")}'`

async function user(args) {
  requireProject()
  const { values } = parseArgs({
    args,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      password: { type: 'string' },
      remote: { type: 'boolean', default: false },
    },
  })
  if (!values.email || !values.name) fail('Uso: atril user --email ana@ejemplo.cl --name "Ana" [--password …] [--remote]')

  const { hashPassword, MIN_PASSWORD_LENGTH } = await loadAtril('src/shared/password.ts')
  // Sin caracteres que se confundan al dictarlos (0/O, 1/l/I).
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const chars = [...crypto.getRandomValues(new Uint8Array(14))].map((b) => alphabet[b % alphabet.length]).join('')
  const password = values.password ?? `${chars.slice(0, 4)}-${chars.slice(4, 9)}-${chars.slice(9)}`
  if (password.length < MIN_PASSWORD_LENGTH) fail(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`)

  const email = values.email.trim().toLowerCase()
  ensureMigrated(values.remote)
  d1(
    values.remote,
    [
      '--command',
      `INSERT INTO users (id, email, name, password_hash)
       VALUES (${sql(crypto.randomUUID())}, ${sql(email)}, ${sql(values.name)}, ${sql(await hashPassword(password))})
       ON CONFLICT(email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash;`,
    ],
    { quiet: true },
  )
  console.log(`\n✔ Usuario listo (${values.remote ? 'producción' : 'local'})`)
  console.log(`  Correo:     ${email}`)
  if (!values.password) console.log(`  Contraseña: ${password}   ← entrégasela; no se vuelve a mostrar`)
}

/**
 * Carga contenido inicial, ya publicado. El archivo (.json, .ts o .js) exporta un objeto con una
 * clave por colección: un objeto para las páginas únicas, un arreglo para las listas.
 */
async function seed(args) {
  requireProject()
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { remote: { type: 'boolean', default: false } },
  })
  if (!positionals[0]) fail('Uso: atril seed contenido.ts [--remote]')

  const config = await load(join(CWD, 'atril.config.ts'))
  const data = await load(resolve(CWD, positionals[0]))
  const { normalize, slugify } = await loadAtril('src/shared/validate.ts')
  const { sanitizeHtml } = await loadAtril('src/worker/sanitize.ts')
  const { localesOf, textOf } = await loadAtril('src/shared/i18n.ts')
  // Con varios idiomas, un texto traducido va como { en: '…', es: '…' } (o un texto simple, que
  // queda en el idioma principal).
  const locales = localesOf(config)

  ensureMigrated(values.remote)
  const count = JSON.parse(d1(values.remote, ['--json', '--command', 'SELECT COUNT(*) AS n FROM entries'], { capture: true }))[0]
    .results[0].n
  if (count > 0) {
    console.log(`La base ya tiene ${count} entradas: no se carga nada (para no pisar lo que se editó).`)
    return
  }

  const now = new Date().toISOString()
  const statements = []
  const insert = (name, collection, slug, position, input) => {
    const json = JSON.stringify(normalize(collection.fields, input, sanitizeHtml, locales))
    statements.push(
      `INSERT INTO entries (id, collection, slug, position, draft, published, published_at, first_published_at, updated_at)
       VALUES (${sql(crypto.randomUUID())}, ${sql(name)}, ${sql(slug)}, ${position}, ${sql(json)}, ${sql(json)}, ${sql(now)}, ${sql(now)}, ${sql(now)});`,
    )
  }

  for (const [name, value] of Object.entries(data)) {
    const collection = config.collections[name]
    if (!collection) fail(`"${name}" no es una colección de atril.config.ts.`)
    if (collection.type === 'single') {
      if (Array.isArray(value)) fail(`"${name}" es una página única: va un objeto, no una lista.`)
      insert(name, collection, '_', 0, value)
    } else {
      if (!Array.isArray(value)) fail(`"${name}" es una lista: va un arreglo de entradas.`)
      const used = new Set()
      value.forEach((item, i) => {
        const base = slugify(textOf(item?.[collection.titleField], locales)) || slugify(collection.singular)
        let slug = base
        for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`
        used.add(slug)
        insert(name, collection, slug, i + 1, item)
      })
    }
  }

  const file = join(mkdtempSync(join(tmpdir(), 'atril-')), 'seed.sql')
  writeFileSync(file, statements.join('\n'))
  d1(values.remote, ['--file', file], { quiet: true })
  console.log(`✔ ${statements.length} entradas cargadas y publicadas (${values.remote ? 'producción' : 'local'}).`)
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

const CONFIG_TEMPLATE = (site) => `import { defineConfig, f } from '${pkg.name}'

/**
 * Qué se puede editar en el sitio. El panel arma los formularios a partir de esto y la API
 * valida contra esto. Campos: text, textarea, richtext, number, boolean, date, url, select,
 * image y list. Todos aceptan \`required\` y \`help\`.
 */
export default defineConfig({
  site: { name: ${JSON.stringify(site)} },
  // Varios idiomas: los textos tendrán una versión por idioma (el primero es el principal).
  // locales: ['es', 'en'],
  collections: {
    portada: {
      type: 'single',
      label: 'Portada',
      fields: {
        titulo: f.text({ label: 'Título', required: true, max: 70 }),
        bajada: f.textarea({ label: 'Texto bajo el título', max: 200, rows: 3 }),
        imagen: f.image({ label: 'Imagen' }),
      },
    },
    proyectos: {
      type: 'list',
      label: 'Proyectos',
      singular: 'proyecto',
      titleField: 'titulo',
      fields: {
        titulo: f.text({ label: 'Título', required: true, max: 80 }),
        resumen: f.textarea({ label: 'Resumen', max: 200 }),
        detalle: f.richtext({ label: 'Descripción' }),
        fotos: f.list({ label: 'Fotos', fields: { foto: f.image({ label: 'Foto' }) } }),
      },
    },
  },
})
`

const WRANGLER_TEMPLATE = (name) => `{
  // CMS hecho con Atril. Los ids se obtienen con los comandos de "Producción" en el README de Atril.
  "name": "${name}",
  "main": "node_modules/${pkg.name}/src/worker/index.ts",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["global_fetch_strictly_public"],
  // El esquema de este sitio y sus rutas propias (.atril/ lo arma el comando atril).
  "alias": {
    "atril-site-config": "./atril.config.ts",
    "atril-site-api": "./.atril/api.ts"
  },
  "assets": {
    "directory": ".atril/admin",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/media/*", "/mcp", "/mcp/*", "/authorize", "/oauth/*", "/.well-known/*"]
  },
  // npx wrangler d1 create ${name}
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "${name}",
      "database_id": "00000000-0000-0000-0000-000000000000",
      // Las de Atril más las del sitio (migrations/), juntas por el comando atril.
      "migrations_dir": ".atril/migrations"
    }
  ],
  // npx wrangler r2 bucket create ${name}-media
  "r2_buckets": [{ "binding": "MEDIA", "bucket_name": "${name}-media" }],
  // npx wrangler kv namespace create OAUTH_KV
  "kv_namespaces": [{ "binding": "OAUTH_KV", "id": "00000000000000000000000000000000" }],
  "vars": {
    // Orígenes que pueden leer la API pública desde el navegador ("*" = cualquiera)
    "ALLOWED_ORIGINS": "*"
  }
  // Secretos opcionales (npx wrangler secret put NOMBRE): DEPLOY_HOOK_URL, PREVIEW_SECRET, READ_TOKEN
}
`

const TSCONFIG_TEMPLATE = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "allowImportingTsExtensions": true,
    "strict": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "skipLibCheck": true,
    "jsx": "preserve",
    "paths": {
      "atril-site-config": ["./atril.config.ts"],
      "atril-site-api": ["./.atril/api.ts"],
      "atril-site-panel": ["./extensions/panel.ts"]
    }
  },
  "include": ["*.ts", "extensions/**/*"]
}
`

function init(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true })
  const folder = basename(CWD)
  const defaultName = folder === 'cms' ? `${basename(dirname(CWD))}-cms` : folder
  const name = slugName(positionals[0] ?? defaultName)
  const created = []
  const write = (file, content) => {
    if (existsSync(join(CWD, file))) return
    writeFileSync(join(CWD, file), content)
    created.push(file)
  }

  write('atril.config.ts', CONFIG_TEMPLATE(titleCase(name.replace(/-cms$/, ''))))
  write('wrangler.jsonc', WRANGLER_TEMPLATE(name))
  write('tsconfig.json', TSCONFIG_TEMPLATE)
  write('.dev.vars.example', '# Copia este archivo a .dev.vars para desarrollo local.\nPREVIEW_SECRET=un-secreto-local\n')
  write('.dev.vars', 'PREVIEW_SECRET=un-secreto-local\n')

  const ignore = join(CWD, '.gitignore')
  const current = existsSync(ignore) ? readFileSync(ignore, 'utf8') : ''
  const missing = ['node_modules', '.atril', '.wrangler', '.dev.vars'].filter(
    (l) => !current.split('\n').some((x) => x.trim().replace(/\/$/, '') === l),
  )
  if (missing.length) {
    appendFileSync(ignore, (current && !current.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n')
    created.push('.gitignore')
  }

  const pkgFile = join(CWD, 'package.json')
  if (existsSync(pkgFile)) {
    const project = JSON.parse(readFileSync(pkgFile, 'utf8'))
    project.scripts = { dev: 'atril dev', deploy: 'atril deploy', ...project.scripts }
    writeFileSync(pkgFile, JSON.stringify(project, null, 2) + '\n')
  }

  console.log(`\n✔ CMS "${name}" listo${created.length ? ` (${created.join(', ')})` : ''}.\n`)
  console.log('Siguientes pasos:')
  console.log('  1. Edita atril.config.ts con lo que se podrá editar en el sitio.')
  console.log('  2. pnpm atril user --email tu@correo.cl --name "Tu nombre"')
  console.log('  3. pnpm dev                 → http://localhost:8787')
  console.log('  Para publicar: pnpm run deploy (ver "Producción" en el README de Atril).')
}

const slugName = (s) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const titleCase = (s) => s.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')

// ---------------------------------------------------------------------------

const HELP = `atril ${pkg.version}

  atril init [nombre]                 Prepara esta carpeta como CMS de un sitio
  atril dev [--port 8787]             Panel y API en local
  atril deploy                        Publica en Cloudflare (panel, migraciones y Worker)
  atril migrate [--remote]            Aplica las migraciones de la base
  atril user --email … --name …       Crea una persona o le cambia la contraseña
             [--password …] [--remote]
  atril seed <archivo> [--remote]     Carga contenido inicial, ya publicado
  atril wrangler …                    El wrangler de Atril, en esta carpeta (secretos, d1, tail…)

  Extensiones del sitio (opcionales): extensions/api.ts, extensions/panel.ts y migrations/.
`

const [command, ...rest] = process.argv.slice(2)
/** Pasa todo a wrangler, con .atril/ al día (para `wrangler secret put`, `d1 execute`, `tail`…). */
async function wranglerCommand(args) {
  // wrangler exige que exista la carpeta del panel (assets.directory), aunque no la use.
  if (existsSync(join(CWD, 'wrangler.jsonc')) && existsSync(join(CWD, 'atril.config.ts'))) {
    prepare()
    await buildPanel()
  }
  wrangler(args)
}

const commands = { init, dev, deploy, migrate, user, seed, wrangler: wranglerCommand }
if (!command || command === 'help' || command === '--help' || command === '-h') console.log(HELP)
else if (command === '--version' || command === '-v') console.log(pkg.version)
else if (!commands[command]) fail(`No existe el comando "${command}".\n${HELP}`)
else await commands[command](rest)
