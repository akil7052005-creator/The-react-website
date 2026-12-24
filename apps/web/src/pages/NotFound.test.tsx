import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import NotFound from './NotFound'

describe('the "Page not found" page', () => {
  it('asks search engines not to list it, and only while it is shown', () => {
    const { unmount } = render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>,
    )
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex')
    unmount()
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull()
  })
})
