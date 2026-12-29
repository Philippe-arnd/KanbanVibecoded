// Boot step (Dockerfile CMD): the account of TEST_USER_EMAIL / TEST_USER_PWD, if
// both are set. No default: an image started without them must not come up with
// a known, verified account.
import dotenv from 'dotenv'

dotenv.config()
const { TEST_USER_EMAIL: email, TEST_USER_PWD: password } = process.env
if (!email || !password) {
  console.log('TEST_USER_EMAIL / TEST_USER_PWD not set: no seed user.')
  process.exit(0)
}

const { AccountExists, createAccount } = await import('../server/accounts.js')
try {
  await createAccount({ email, password, name: 'Test User' })
  console.log('Seed user created.')
} catch (e) {
  if (!(e instanceof AccountExists)) {
    console.error('Seed user:', e.cause?.message ?? e.message)
    process.exit(1)
  }
  console.log('Seed user already there.')
}
process.exit(0)
