/**
 * Crea (o reemplaza la contraseña de) una persona que puede entrar al panel.
 *
 *   pnpm user:create --email ana@ejemplo.cl --name "Ana" [--password …] [--remote]
 *
 * Sin --password genera una contraseña segura y la muestra una vez, para que
 * se la entregues a la persona (podrá cambiarla desde el panel).
 * Sin --remote escribe en la base local de desarrollo.
 */
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { hashPassword, MIN_PASSWORD_LENGTH } from '../src/shared/password.ts'

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    password: { type: 'string' },
    remote: { type: 'boolean', default: false },
  },
})

if (!values.email || !values.name) {
  console.error('Uso: pnpm user:create --email ana@ejemplo.cl --name "Ana" [--password …] [--remote]')
  process.exit(1)
}

function generatePassword() {
  // Sin caracteres que se confundan al dictarlos (0/O, 1/l/I).
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(14))
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4, 9)}-${chars.slice(9)}`
}

const password = values.password ?? generatePassword()
if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  process.exit(1)
}

const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const sql = `INSERT INTO users (id, email, name, password_hash)
VALUES (${q(crypto.randomUUID())}, ${q(values.email.trim().toLowerCase())}, ${q(values.name)}, ${q(await hashPassword(password))})
ON CONFLICT(email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash;`

execFileSync(
  'npx',
  ['wrangler', 'd1', 'execute', 'atril', values.remote ? '--remote' : '--local', '--command', sql],
  { stdio: ['ignore', 'ignore', 'inherit'] },
)

console.log(`\n✔ Usuario listo (${values.remote ? 'producción' : 'local'})`)
console.log(`  Correo:     ${values.email}`)
if (!values.password) console.log(`  Contraseña: ${password}   ← entrégasela; no se vuelve a mostrar`)
