import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RouteError from './RouteError'

function Boom(): never {
  throw new Error('kaboom at secretModule.ts:42')
}

describe('RouteError', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows a friendly message without the error or its stack trace', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const router = createMemoryRouter([{ path: '/', element: <Boom />, errorElement: <RouteError /> }])
    const { container } = render(<RouterProvider router={router} />)

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/kaboom|secretModule|at Boom/)
    expect(container.querySelector('pre')).toBeNull()
  })

  it('a page file replaced by a deploy says a new version is available (and reloads itself once)', async () => {
    window.sessionStorage.clear()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    function Gone(): never {
      throw new TypeError('Failed to fetch dynamically imported module: https://www.wedmanage.com/assets/Expenses-abc.js')
    }
    const router = createMemoryRouter([{ path: '/', element: <Gone />, errorElement: <RouteError /> }])
    render(<RouterProvider router={router} />)

    expect(await screen.findByText('A new version is available')).toBeInTheDocument()
    expect(screen.queryByText('Something went wrong')).toBeNull()
    expect(reload).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })
})
