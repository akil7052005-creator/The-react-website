import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { liveRunner } from '../../components/face/live/liveRunner'
import FaceEventPage from './FaceEventPage'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const summary = { events: 1, guests: 0, scanned: 0, delivered: 0, available: true, canEnable: true, unavailableReason: null }

/** The event page at /face-recognition/:projectId, where the server answers the event's own request with `event`. */
function open(event: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => (String(input).includes('/face-recognition/summary') ? json(summary) : event())),
  )
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter([{ path: '/face-recognition', element: <p>The list</p> }, { path: '/face-recognition/:projectId', element: <FaceEventPage /> }], { initialEntries: ['/face-recognition/gone-1?tab=live'] })
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

beforeEach(() => void vi.spyOn(liveRunner, 'checkResume').mockResolvedValue(undefined))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the event page when the event cannot be found', () => {
  it('an event that is gone says so and offers the way back, not a Retry that can never work', async () => {
    open(() => json({ message: 'Face Recognition event not found' }, 404))
    expect(await screen.findByRole('heading', { name: 'This event is not available' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Face Recognition' })).toHaveAttribute('href', '/face-recognition')
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
  })

  it('any other failure (the server was busy) still offers Retry', async () => {
    open(() => json({ message: 'Something went wrong' }, 500))
    expect(await screen.findByRole('button', { name: /Retry/ })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'This event is not available' })).toBeNull()
  })
})
