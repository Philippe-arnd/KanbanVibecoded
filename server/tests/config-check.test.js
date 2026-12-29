import { describe, it, expect } from 'vitest'
import { checkConfig } from '../config-check.js'

const good = {
  DATABASE_URL: 'postgresql://kanban_app:pw@db:5432/kanban',
  ADMIN_DATABASE_URL: 'postgres://owner:pw@db:5432/kanban?sslmode=verify-full',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'https://kanban.example.org',
  TASKS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
}

describe('checkConfig', () => {
  it('accepts a complete configuration, and a local one', () => {
    expect(checkConfig(good)).toEqual({ errors: [], warnings: [] })
    const local = { ...good, BETTER_AUTH_URL: 'http://localhost:3000' }
    expect(checkConfig(local)).toEqual({ errors: [], warnings: [] })
  })

  it('names every missing setting at once', () => {
    const { errors } = checkConfig({})
    for (const name of Object.keys(good))
      expect(errors.some((e) => e.startsWith(`${name} is not set`))).toBe(true)
    expect(errors).toHaveLength(5)
  })

  it('refuses wrong values without printing them', () => {
    const wrong = {
      DATABASE_URL: 'mysql://hunter2@db/x',
      ADMIN_DATABASE_URL: 'hunter2',
      BETTER_AUTH_SECRET: 'hunter2',
      BETTER_AUTH_URL: 'hunter2.example.org',
      TASKS_ENCRYPTION_KEY: 'hunter2',
      PORT: 'hunter2',
    }
    const { errors } = checkConfig(wrong)
    expect(errors).toHaveLength(6)
    expect(errors.join()).not.toContain('hunter2')
  })

  it('only warns about what may still work', () => {
    const { errors, warnings } = checkConfig({
      ...good,
      BETTER_AUTH_URL: 'http://192.168.1.20:3000',
      SMTP_HOST: 'smtp.example.org',
      FIRST_USER_EMAIL: 'me@example.org',
    })
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(3)
  })
})
