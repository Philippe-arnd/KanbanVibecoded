import { adminDb } from './index.js'
import { sql } from 'drizzle-orm'
import pg from 'pg'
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

// Makes the app role when it is missing: a first start, or a database restored
// from a dump (dumps hold no roles). Both connection strings must name the same
// server, or the role would appear on the wrong one.
async function createAppRole(role) {
  const app = new URL(process.env.DATABASE_URL)
  const admin = new URL(process.env.ADMIN_DATABASE_URL)
  if (app.host !== admin.host || app.pathname !== admin.pathname || !app.password) return false
  const password = pg.escapeLiteral(decodeURIComponent(app.password))
  try {
    await adminDb.execute(
      sql`CREATE ROLE ${sql.identifier(role)} LOGIN PASSWORD ${sql.raw(password)}`
    )
  } catch (e) {
    // The message of a failed query holds the query, password included
    // eslint-disable-next-line preserve-caught-error -- the original error holds the password
    throw new Error(`cannot create the role "${role}": ${e.cause?.message ?? 'unknown error'}`)
  }
  console.log(`[RLS] App role "${role}" created.`)
  return true
}

// On many managed databases the admin role is neither superuser nor BYPASSRLS. It
// owns the tables, and FORCE makes row level security apply to owners too:
// migrations, the encryption check and pg_dump would then see no task at all.
// The app has its own role, so FORCE protects nothing there: lift it. It stays
// when the app role is the owner, or a member of it.
async function letOwnerRead(role) {
  const { rows } = await adminDb.execute(
    sql`SELECT row_security_active('tasks') AS blind, pg_has_role(${role}, current_user, 'MEMBER') AS same`
  )
  if (!rows[0].blind || rows[0].same) return
  await adminDb.execute(sql`ALTER TABLE "tasks" NO FORCE ROW LEVEL SECURITY`)
  await adminDb.execute(sql`ALTER TABLE "activity" NO FORCE ROW LEVEL SECURITY`)
  console.log('[RLS] The admin role cannot bypass RLS: owner exempted, app role still isolated.')
}

async function grantAppRole() {
  const role = appRoleFromUrl(process.env.DATABASE_URL)
  if (!role) {
    console.warn('[RLS] DATABASE_URL has no usable role name: grants skipped.')
    return
  }
  const find = async () =>
    (
      await adminDb.execute(
        sql`SELECT rolsuper, rolbypassrls, rolname = current_user AS is_admin FROM pg_roles WHERE rolname = ${role}`
      )
    ).rows
  let rows = await find()
  if (rows.length === 0 && (await createAppRole(role))) rows = await find()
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
  await letOwnerRead(role)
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
