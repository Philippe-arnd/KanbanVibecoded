// A whole instance for integration tests: the real app and real sign-in, on an
// empty in-memory database (scripts/memory-db.js). Row level security is not
// covered here but by test-rls.js, on a real Postgres in CI.
import { randomBytes } from 'node:crypto'
import request from 'supertest'
import { vi } from 'vitest'
import { startMemoryDb } from '../../../scripts/memory-db.js'

export const PASSWORD = 'correct horse battery'

/** Starts an instance with its own database and its own TASKS_ENCRYPTION_KEY. */
export async function startInstance() {
  const { pg, url, stop } = await startMemoryDb()
  vi.stubEnv('DATABASE_URL', url)
  vi.stubEnv('ADMIN_DATABASE_URL', url)
  vi.stubEnv('TASKS_ENCRYPTION_KEY', randomBytes(32).toString('base64'))
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-of-more-than-32-characters')
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000')
  // Fresh modules: crypto.js and db/index.js read their settings on import.
  vi.resetModules()
  const { app } = await import('../../index.js')
  const { closeDb } = await import('../../db/index.js')

  return {
    app,
    pg,
    /** A signed-in user: a supertest agent holding the session cookie, and the user id. */
    async signUp(email = `${randomBytes(4).toString('hex')}@example.com`) {
      const agent = request.agent(app).set('Origin', 'http://localhost:3000') // like a browser
      const res = await agent
        .post('/api/auth/sign-up/email')
        .send({ email, password: PASSWORD, name: 'Test' })
      if (res.status !== 200) throw new Error(`sign-up: ${res.status} ${res.text}`)
      await pg.query('UPDATE "user" SET email_verified = true WHERE email = $1', [email])
      const signedIn = await agent
        .post('/api/auth/sign-in/email')
        .send({ email, password: PASSWORD })
      if (signedIn.status !== 200) throw new Error(`sign-in: ${signedIn.status} ${signedIn.text}`)
      return { agent, email, id: signedIn.body.user.id }
    },
    async stop() {
      await closeDb()
      await stop()
    },
  }
}
