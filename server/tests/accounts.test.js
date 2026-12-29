import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import request from 'supertest'
import { startInstance } from './helpers/instance.js'

// Each run starts a whole Node process: slow on a busy machine
describe('accounts made on the server', { timeout: 40_000 }, () => {
  let instance
  const run = (...args) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        ['scripts/create-user.js', ...args],
        { env: process.env },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })
      )
    })
  const signIn = (email, password) =>
    request(instance.app).post('/api/auth/sign-in/email').send({ email, password })
  const passwordIn = ({ stdout }) => /Password: (\S+)/.exec(stdout)[1]

  beforeAll(async () => {
    instance = await startInstance()
  }, 30_000)
  afterAll(() => instance.stop())

  it('creates one that can sign in, then gives it a new password', async () => {
    const made = await run('Me@Example.org')
    expect(made.code).toBe(0)
    expect((await signIn('me@example.org', passwordIn(made))).status).toBe(200)

    const again = await run('me@example.org')
    expect(again).toMatchObject({ code: 1 })
    expect(again.stderr).toMatch(/already exists/)

    const reset = await run('me@example.org', '--new-password')
    expect((await signIn('me@example.org', passwordIn(made))).status).toBe(401)
    expect((await signIn('me@example.org', passwordIn(reset))).status).toBe(200)
  })

  it('lets in someone who signed up and never got the email, and only then', async () => {
    const body = { email: 'late@example.org', password: 'their first password', name: 'Late' }
    await request(instance.app).post('/api/auth/sign-up/email').send(body).expect(200)
    expect((await signIn(body.email, body.password)).status).toBe(403)
    const made = await run(body.email)
    expect((await signIn(body.email, passwordIn(made))).status).toBe(200)
  })

  it('refuses what is not an email, and an unknown account', async () => {
    expect((await run('nobody')).code).toBe(1)
    expect((await run('no@example.org', '--new-password')).stderr).toMatch(/No account/)
  })
})
