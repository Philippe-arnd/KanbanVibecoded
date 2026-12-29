// An empty in-memory Postgres (PGlite) with every migration applied: no Docker,
// nothing on disk. For the sandbox and the integration tests, never for real
// data: PGlite is a dev dependency, absent from the production image.
// It has one role, a superuser: row level security does not apply there.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'

const migrationsFolder = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../server/drizzle'
)

/** `{ pg, url, stop() }`: `url` is a normal connection string, on this machine only. */
export async function startMemoryDb() {
  const pg = await PGlite.create()
  await migrate(drizzle(pg), { migrationsFolder })
  const socket = new PGLiteSocketServer({ db: pg, port: 0, maxConnections: 20 })
  await socket.start()
  return {
    pg,
    url: `postgresql://postgres@${socket.getServerConn()}/postgres`,
    async stop() {
      await socket.stop()
      await pg.close()
    },
  }
}
