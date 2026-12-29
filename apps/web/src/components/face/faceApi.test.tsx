import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/render'
import { faceKeys, useFaceActions, useFaceEvent } from './faceApi'

afterEach(() => vi.unstubAllGlobals())

const PROJECT = 'p1'
const review = { guest: { id: 'g1', name: 'Kavin' }, matches: [] }

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const spy = vi.spyOn(qc, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useFaceActions(PROJECT), { wrapper })
  const asked = () => spy.mock.calls.map(([f]) => JSON.stringify((f as { queryKey: unknown }).queryKey))
  return { qc, result, asked }
}

describe('deleting the Face Recognition setup of an event', () => {
  it('does not ask for the deleted event again while its page is still showing (that would only come back "not found")', async () => {
    const fetchMock = mockFetch({ body: { projectId: PROJECT } }, { body: {} })
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    // The event's page is on screen: its query is being watched.
    const { result } = renderHook(() => ({ event: useFaceEvent(PROJECT), actions: useFaceActions(PROJECT) }), { wrapper })
    await waitFor(() => expect(result.current.event.isSuccess).toBe(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await act(() => result.current.actions.remove.mutateAsync())
    // Only the delete itself went out: the event, its lists and counts are marked old, to be asked for when next shown.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(qc.getQueryState(faceKeys.event(PROJECT))?.isInvalidated).toBe(true)
    expect(result.current.event.isError).toBe(false)
  })
})

describe('a change made to a guest on the Guests (review) page', () => {
  it('adding missed photos also refreshes the People page, so the guest’s own page shows them at once', async () => {
    mockFetch({ body: review })
    const { result, asked } = setup()
    await act(() => result.current.addMatches.mutateAsync({ guestId: 'g1', photoIds: ['a', 'b'] }))
    await waitFor(() => expect(asked()).toContain(JSON.stringify(faceKeys.people(PROJECT))))
    expect(asked()).toContain(JSON.stringify(['face', 'guests', PROJECT]))
    expect(asked()).toContain(JSON.stringify(faceKeys.event(PROJECT)))
  })

  it.each([
    ['taking a wrong photo off', (r: ReturnType<typeof setup>['result']) => r.current.removeMatch.mutateAsync({ guestId: 'g1', matchId: 'm1' })],
    ['marking the guest reviewed', (r: ReturnType<typeof setup>['result']) => r.current.reviewed.mutateAsync('g1')],
  ])('%s refreshes the People page too', async (_name, run) => {
    mockFetch({ body: review })
    const { result, asked } = setup()
    await act(() => run(result))
    await waitFor(() => expect(asked()).toContain(JSON.stringify(faceKeys.people(PROJECT))))
  })

  it('a stale People page that is not on screen is marked old, so it asks again when it is opened', async () => {
    mockFetch({ body: review })
    const { qc, result } = setup()
    qc.setQueryData([...faceKeys.people(PROJECT), 'g1'], { guest: { id: 'g1' }, photos: [] })
    await act(() => result.current.addMatches.mutateAsync({ guestId: 'g1', photoIds: ['a'] }))
    await waitFor(() => expect(qc.getQueryState([...faceKeys.people(PROJECT), 'g1'])?.isInvalidated).toBe(true))
  })
})
