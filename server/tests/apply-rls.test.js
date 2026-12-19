import { describe, it, expect } from 'vitest'
import { appRoleFromUrl } from '../db/apply-rls.js'

describe('appRoleFromUrl', () => {
  it('reads the role of DATABASE_URL', () => {
    expect(appRoleFromUrl('postgres://kanban_app:pw@db:5432/kanban_prod')).toBe('kanban_app')
  })
  it('refuses missing or unsafe role names', () => {
    expect(appRoleFromUrl(undefined)).toBe(null)
    expect(appRoleFromUrl('not a url')).toBe(null)
    expect(appRoleFromUrl('postgres://a%22b:pw@db/x')).toBe(null)
  })
})
