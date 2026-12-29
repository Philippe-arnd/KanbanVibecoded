// First boot step (Dockerfile CMD): every setting that is missing or wrong, in
// one message, instead of one crash per setting. Prints names, never values.
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const isPostgresUrl = (value) =>
  URL.canParse(value) && ['postgres:', 'postgresql:'].includes(new URL(value).protocol)

const isLocal = ({ hostname }) => ['localhost', '127.0.0.1', '[::1]'].includes(hostname)

const isPort = (value) => /^\d+$/.test(value) && Number(value) > 0 && Number(value) < 65536

/** `errors` stop the start, `warnings` do not. */
export function checkConfig(env) {
  const errors = []
  const warnings = []

  for (const [name, use] of [
    ['DATABASE_URL', 'the restricted role the app uses'],
    ['ADMIN_DATABASE_URL', 'the role that owns the tables, for migrations'],
  ]) {
    if (!env[name]) errors.push(`${name} is not set (${use}).`)
    else if (!isPostgresUrl(env[name]))
      errors.push(
        `${name} is not a valid postgresql:// address. Special characters in the password must be URL-encoded.`
      )
  }

  if (!env.BETTER_AUTH_SECRET)
    errors.push('BETTER_AUTH_SECRET is not set. Make one: openssl rand -hex 32')
  else if (env.BETTER_AUTH_SECRET.length < 32)
    errors.push('BETTER_AUTH_SECRET needs at least 32 characters. Make one: openssl rand -hex 32')

  const url = env.BETTER_AUTH_URL || env.BETTER_AUTH_BASE_URL
  if (!url)
    errors.push(
      'BETTER_AUTH_URL is not set: the address people type, such as https://kanban.example.org'
    )
  else if (!URL.canParse(url) || !['http:', 'https:'].includes(new URL(url).protocol))
    errors.push('BETTER_AUTH_URL is not an address such as https://kanban.example.org')
  else if (new URL(url).protocol === 'http:' && !isLocal(new URL(url)))
    warnings.push('BETTER_AUTH_URL does not start with https://: sign-in may not work.')

  if (!env.TASKS_ENCRYPTION_KEY)
    errors.push(
      'TASKS_ENCRYPTION_KEY is not set. Make one, and keep a copy: openssl rand -base64 32'
    )
  else if (Buffer.from(env.TASKS_ENCRYPTION_KEY, 'base64').length !== 32)
    errors.push('TASKS_ENCRYPTION_KEY must be 32 bytes in base64: openssl rand -base64 32')

  for (const name of ['SERVER_PORT', 'PORT'])
    if (env[name] && !isPort(env[name])) errors.push(`${name} is not a port number.`)

  if (env.SMTP_HOST && !isPort(env.SMTP_PORT ?? ''))
    warnings.push('SMTP_HOST is set without a valid SMTP_PORT: emails may not leave.')
  if (Boolean(env.FIRST_USER_EMAIL) !== Boolean(env.FIRST_USER_PASSWORD))
    warnings.push('FIRST_USER_EMAIL and FIRST_USER_PASSWORD go together: no account is made.')

  return { errors, warnings }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  dotenv.config({ quiet: true })
  const { errors, warnings } = checkConfig(process.env)
  for (const w of warnings) console.warn(`[config] WARNING: ${w}`)
  if (errors.length > 0) {
    console.error('[config] The app cannot start. To fix:')
    for (const e of errors) console.error(`[config]   - ${e}`)
    console.error('[config] Every setting is explained in .env.example and docs/self-hosting.md.')
    process.exit(1)
  }
}
