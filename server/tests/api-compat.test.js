import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { breakingChanges } from '../../scripts/check-api-compat.js'

const spec = JSON.parse(readFileSync(new URL('../../docs/openapi.json', import.meta.url), 'utf8'))
const changed = (edit) => {
  const copy = structuredClone(spec)
  edit(copy)
  return copy
}
const body = (s, path, verb) => s.paths[path][verb].requestBody.content['application/json'].schema
const answer = (s, path, verb, status) =>
  s.paths[path][verb].responses[status].content['application/json'].schema

describe('breaking changes of the API', () => {
  it('accepts no change, and additions', () => {
    expect(breakingChanges(spec, spec)).toEqual([])
    const more = changed((s) => {
      s.paths['/new'] = { get: {} }
      body(s, '/tasks', 'post').properties.color = { type: 'string' }
      answer(s, '/tasks', 'post', 201).properties.color = { type: 'string' }
      s.paths['/tasks'].get.parameters.push({ name: 'x', in: 'query', schema: { type: 'string' } })
    })
    expect(breakingChanges(spec, more)).toEqual([])
  })

  it.each([
    ['a removed operation', (s) => delete s.paths['/sync'], /GET \/sync: removed/],
    [
      'a removed answer field',
      (s) => delete answer(s, '/tasks', 'post', 201).properties.title,
      /title: removed/,
    ],
    [
      'a removed column',
      (s) => body(s, '/tasks', 'post').properties.columnId.enum.pop(),
      /columnId: no longer accepts later/,
    ],
    [
      'a newly required field',
      (s) => body(s, '/tasks', 'post').required.push('type'),
      /type: became required/,
    ],
    [
      'a changed type',
      (s) => (answer(s, '/tasks', 'post', 201).properties.position.type = 'string'),
      /position: type number became string/,
    ],
    ['a removed filter', (s) => (s.paths['/tasks'].get.parameters = []), /\?q: removed/],
    [
      'a stricter access',
      (s) => (s.paths['/tasks'].post['x-access'] = 'session'),
      /access went from write to session/,
    ],
    [
      'a removed batch operation',
      (s) => body(s, '/tasks/batch', 'post').properties.operations.items.oneOf.shift(),
      /<create>: removed/,
    ],
  ])('refuses %s', (_, edit, message) => {
    expect(breakingChanges(spec, changed(edit)).join('\n')).toMatch(message)
  })
})
