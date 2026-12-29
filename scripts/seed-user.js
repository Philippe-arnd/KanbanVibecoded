// Boot step (Dockerfile CMD): the account of FIRST_USER_EMAIL / FIRST_USER_PASSWORD,
// if both are set, for platforms without a terminal. TEST_USER_EMAIL / TEST_USER_PWD
// are their former names. No default: an image started without them must not come up with
// a known, verified account.
import dotenv from 'dotenv'

dotenv.config()
const { env } = process
const email = env.FIRST_USER_EMAIL || env.TEST_USER_EMAIL
const password = env.FIRST_USER_PASSWORD || env.TEST_USER_PWD
if (!email || !password) {
  console.log('FIRST_USER_EMAIL / FIRST_USER_PASSWORD not set: no account made.')
  process.exit(0)
}

const { AccountExists, createAccount } = await import('../server/accounts.js')
try {
  await createAccount({ email, password })
  console.log('First account created.')
} catch (e) {
  if (!(e instanceof AccountExists)) {
    console.error('First account:', e.cause?.message ?? e.message)
    process.exit(1)
  }
  console.log('First account already there.')
}
process.exit(0)
