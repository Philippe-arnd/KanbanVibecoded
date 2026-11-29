import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import pg from 'pg'
import * as schema from './schema.js'
import { lens } from '../openlens.js'
import dotenv from 'dotenv'

dotenv.config()

const getUsername = (url) => {
  try {
    if (!url) return 'NON DÉFINIE';
    const match = url.match(/^postgres(?:ql)?:\/\/([^:]+):/);
    return match ? match[1] : 'FORMAT INVALIDE';
  } catch { return 'ERREUR'; }
};

const rawAdminUrl = process.env.ADMIN_DATABASE_URL;
const rawStandardUrl = process.env.DATABASE_URL;

// Diagnostic pour comparer les URLs sans afficher les secrets
console.log(`[DB Init] Admin User: ${getUsername(rawAdminUrl)}`);
console.log(`[DB Init] Standard User: ${getUsername(rawStandardUrl)}`);

if (rawAdminUrl === rawStandardUrl) {
    console.warn("⚠️ ALERTE : ADMIN_DATABASE_URL est identique à DATABASE_URL dans l'environnement !");
}

// Connexion standard
const pool = new pg.Pool({ connectionString: rawStandardUrl })
// OpenLens: queries, their time and the wait for a connection per route
// (counts only, never the SQL). No-op without OpenLens or under tests.
lens?.instrumentPg(pool)
export const db = drizzle(pool, { schema })

// Connexion Admin - On utilise EXCLUSIVEMENT ADMIN_DATABASE_URL
// Si elle est absente, on le dit clairement pour que le script RLS échoue
const adminPool = rawAdminUrl ? new pg.Pool({ connectionString: rawAdminUrl }) : null
if (adminPool) lens?.instrumentPg(adminPool)
export const adminDb = adminPool ? drizzle(adminPool, { schema }) : null;

export async function withRLS(userId, callback) {
  return await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`)
    return await callback(tx)
  })
}
