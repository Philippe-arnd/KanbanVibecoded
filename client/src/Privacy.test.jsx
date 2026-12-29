import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Privacy } from './Privacy'

const text = (props) =>
  render(
    <MemoryRouter>
      <Privacy {...props} />
    </MemoryRouter>
  ).container.textContent

describe('Privacy page', () => {
  afterEach(cleanup)

  it('makes the maintainer’s commitments on the hosted instance only', () => {
    expect(text({ hostname: 'kanban.philapps.com', analytics: true })).toMatch(
      /the maintainer commits not to use the key/
    )
    cleanup()
    const other = text({ hostname: 'kanban.example.org', analytics: false })
    expect(other).not.toMatch(/maintainer|Scaleway|14 copies/)
    expect(other).toMatch(/This instance collects none/)
  })
})
