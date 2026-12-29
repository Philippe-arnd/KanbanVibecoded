import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { generatedDocs } from '../../scripts/generate-docs.js'

describe('generated documents', () => {
  it('are up to date (run `npm run docs:generate`)', async () => {
    for (const [path, content] of Object.entries(await generatedDocs())) {
      expect(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'), path).toBe(content)
    }
  })
})
