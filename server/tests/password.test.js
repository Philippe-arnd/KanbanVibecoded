import { afterAll, beforeAll, expect, it } from 'vitest'
import request from 'supertest'
import { PASSWORD, startInstance } from './helpers/instance.js'

const NEW_PASSWORD = 'another long password'
let instance

beforeAll(async () => {
  instance = await startInstance()
}, 60_000)
afterAll(() => instance?.stop())

it('signs out the other devices when the password changes, and keeps this one', async () => {
  const { agent, email, id } = await instance.signUp()
  await request(instance.app)
    .post('/api/auth/sign-in/email')
    .send({ email, password: PASSWORD })
    .expect(200)
  const sessions = async () =>
    (await instance.pg.query('SELECT id FROM session WHERE user_id = $1', [id])).rows.map(
      (r) => r.id
    )
  const before = await sessions()
  expect(before.length).toBeGreaterThan(1)

  // As the pages already open send it, without asking for anything more
  await agent
    .post('/api/auth/change-password')
    .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
    .expect(200)

  const after = await sessions()
  expect(after).toHaveLength(1)
  expect(before).not.toContain(after[0])
  await agent.get('/api/v1/tasks').expect(200)
})
