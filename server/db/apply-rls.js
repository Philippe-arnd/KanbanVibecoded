import { adminDb } from './index.js'
import { sql } from 'drizzle-orm'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// The role the app connects with (DATABASE_URL). Tables are created by the
// admin role (migrations), so the app role needs explicit DML grants.
export function appRoleFromUrl(url) {
  if (!url) return null
  try {
    const name = decodeURIComponent(new URL(url).username)
    return /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name) ? name : null
  } catch {
    return null
  }
}

async function grantAppRole() {
  const role = appRoleFromUrl(process.env.DATABASE_URL)
  if (!role) {
    console.warn('[RLS] DATABASE_URL has no usable role name: grants skipped.')
    return
  }
  const { rows } = await adminDb.execute(
    sql`SELECT rolsuper, rolbypassrls, rolname = current_user AS is_admin FROM pg_roles WHERE rolname = ${role}`
  )
  if (rows.length === 0) {
    console.warn(`[RLS] Role "${role}" from DATABASE_URL does not exist: grants skipped.`)
    return
  }
  const { rolsuper, rolbypassrls, is_admin } = rows[0]
  if (rolsuper || rolbypassrls) {
    console.warn(
      `[RLS] WARNING: the app role "${role}" is a superuser or has BYPASSRLS: row level security does not apply to it.`
    )
  }
  if (is_admin) return

  const r = sql.identifier(role)
  await adminDb.execute(sql`GRANT USAGE ON SCHEMA public TO ${r}`)
  await adminDb.execute(
    sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${r}`
  )
  await adminDb.execute(sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${r}`)
  await adminDb.execute(
    sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${r}`
  )
  await adminDb.execute(
    sql`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${r}`
  )
  console.log(`[RLS] DML granted to app role "${role}".`)
}

async function applyRLS() {
  console.log('[RLS] Applying Row Level Security policies...')

  if (!adminDb) {
    console.error('[RLS] adminDb is not configured: set ADMIN_DATABASE_URL.')
    process.exit(1)
  }

  try {
    const sqlPath = path.join(__dirname, 'apply-rls.sql')
    const sqlContent = fs.readFileSync(sqlPath, 'utf8')

    await adminDb.execute(sql.raw(sqlContent))
    console.log('[RLS] Policies applied successfully.')
    await grantAppRole()
  } catch (error) {
    console.error('[RLS] Error applying policies:')
    console.error(error.message || error)
    process.exit(1)
  }
}

if (process.argv[1] === __filename) {
  applyRLS().then(() => process.exit(0))
}
