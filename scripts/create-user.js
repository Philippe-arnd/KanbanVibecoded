// Creates an account from the server, for an instance that sends no email:
//   docker compose exec app node scripts/create-user.js you@example.org
// The email is taken as verified: only whoever runs the server can do this.
// The password is made here and printed once. With --new-password, gives a new
// one to an existing account and signs it out everywhere.
import { parseArgs } from 'node:util'

process.env.OPENLENS_DISABLED = '1'
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { 'new-password': { type: 'boolean', default: false } },
})
if (positionals.length !== 1) {
  console.error('Usage: node scripts/create-user.js <email> [--new-password]')
  process.exit(1)
}

const { randomBytes } = await import('node:crypto')
const { createAccount, setPassword } = await import('../server/accounts.js')
const { closeDb } = await import('../server/db/index.js')
const [email] = positionals
const password = randomBytes(12).toString('base64url')
try {
  if (values['new-password']) await setPassword({ email, password })
  else await createAccount({ email, password })
  console.log(
    `\nEmail:    ${email}\nPassword: ${password}\n\nChange it in the app: Settings, Password.`
  )
} catch (e) {
  // A failed query's message holds its parameters: only its cause is shown.
  console.error(e.cause?.message ?? e.message)
  process.exitCode = 1
} finally {
  await closeDb()
}
