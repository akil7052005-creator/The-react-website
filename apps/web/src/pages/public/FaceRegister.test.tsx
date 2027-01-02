import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryKey } from '../../components/face/guestMemory'
import FaceRegister from './FaceRegister'

const PAGE = { state: 'open', eventName: 'Meena & Arun', coupleName: 'Meena & Arun', welcomeMessage: '', coverUrl: null, retentionDays: 60, consentText: '', photoCheck: false, live: true }
const asha = { name: 'Asha', phone: '9840033333', token: 'del-asha', gallery: '/p/tok-asha-aaaaaaaaaaaaaaaa' }
const kiran = { name: 'Kiran', phone: '9840033333', token: 'del-kiran', gallery: '/p/tok-kiran-bbbbbbbbbbbbbbb' }

function Where() {
  const l = useLocation()
  return <p data-testid="where">{l.pathname + l.search}</p>
}

function open(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(
    [
      { path: '/f/:code', element: <FaceRegister /> },
      { path: '/p/:token', element: <Where /> },
    ],
    { initialEntries: [path] },
  )
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(PAGE), { status: 200, headers: { 'Content-Type': 'application/json' } })))
})
afterEach(() => vi.unstubAllGlobals())

describe('The event link a guest opens (/f/<code>)', () => {
  it('a phone that never registered here starts at the welcome step', async () => {
    open('/f/abc')
    expect(await screen.findByRole('button', { name: 'Get started' })).toBeInTheDocument()
  })

  it('a phone that registered one person opens that person’s photos straight away, without asking again', async () => {
    localStorage.setItem(memoryKey('abc'), JSON.stringify([asha]))
    open('/f/abc')
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/tok-asha-aaaaaaaaaaaaaaaa')
    expect(screen.queryByRole('button', { name: 'Get started' })).toBeNull()
  })

  it('a phone that registered several people shows who to open, and can still add another', async () => {
    localStorage.setItem(memoryKey('abc'), JSON.stringify([asha, kiran]))
    open('/f/abc')
    expect(await screen.findByRole('link', { name: 'Open Asha’s photos' })).toHaveAttribute('href', asha.gallery)
    expect(screen.getByRole('link', { name: 'Open Kiran’s photos' })).toHaveAttribute('href', kiran.gallery)
    expect(screen.getByRole('button', { name: 'Add another person (same number)' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Get started' })).toBeNull()
  })

  it('"?new=1" (Register someone else) opens the form even on a phone that registered before', async () => {
    localStorage.setItem(memoryKey('abc'), JSON.stringify([asha]))
    open('/f/abc?new=1')
    expect(await screen.findByRole('button', { name: 'Get started' })).toBeInTheDocument()
    expect(screen.queryByTestId('where')).toBeNull()
  })

  it('an old entry with no photos page (an older phone) still starts at the welcome step', async () => {
    localStorage.setItem(memoryKey('abc'), 'just-a-token')
    open('/f/abc')
    expect(await screen.findByRole('button', { name: 'Get started' })).toBeInTheDocument()
  })
})
