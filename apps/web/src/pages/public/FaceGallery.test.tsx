import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import type { FaceGalleryDto } from '@weddyzone/shared'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../test/render'
import FaceGallery from './FaceGallery'

afterEach(() => vi.unstubAllGlobals())

const photo = (n: number) => ({ id: `m${n}`, thumbUrl: `/t${n}`, viewUrl: `/v${n}`, downloadUrl: `/d${n}` })
const base: FaceGalleryDto = { guestName: 'Kavin', eventName: 'Meena & Arun', studioName: 'Golden Hour', expiresOn: null, photos: [], zipUrl: null }

function stubGallery(body: Partial<FaceGalleryDto>) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...base, ...body }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
}

describe('A guest’s link page (/p/<token>)', () => {
  it('live gallery on, nothing found yet: says the photos will appear by themselves', async () => {
    stubGallery({ live: true })
    renderPage(<FaceGallery />)
    expect(await screen.findByText(/Hi Kavin, your photos will appear here as soon as the photographer adds them/)).toBeInTheDocument()
    expect(screen.getByText(/Live: more photos appear here as they are found/)).toBeInTheDocument()
    expect(screen.queryByText(/not ready yet/)).toBeNull()
  })

  it('live gallery on, photos found so far: shows them and keeps saying more are coming', async () => {
    stubGallery({ live: true, photos: [photo(1), photo(2)], zipUrl: '/zip' })
    renderPage(<FaceGallery />)
    expect(await screen.findByText(/here are your 2 photos so far/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Open photo/ })).toHaveLength(2)
    expect(screen.getByRole('link', { name: /Download all/ })).toBeInTheDocument()
    expect(screen.getByText(/Live: more photos appear here/)).toBeInTheDocument()
  })

  it('live gallery off, not shared yet: the link opens and says the photos are not ready yet', async () => {
    stubGallery({ waiting: true })
    renderPage(<FaceGallery />)
    expect(await screen.findByText(/Hi Kavin, your photos are not ready yet/)).toBeInTheDocument()
    expect(screen.getByText(/this page updates by itself/)).toBeInTheDocument()
    expect(screen.queryByText(/Live:/)).toBeNull()
    expect(screen.queryByRole('link', { name: /Download all/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Open photo/ })).toBeNull()
    // The guest can still delete their data from it.
    expect(screen.getByRole('button', { name: 'Delete my data' })).toBeInTheDocument()
  })

  it('shared by the studio: all the photos, no "live" or "not ready" note', async () => {
    stubGallery({ photos: [photo(1), photo(2), photo(3)], zipUrl: '/zip', expiresOn: '2027-02-01' })
    renderPage(<FaceGallery />)
    expect(await screen.findByText(/here are your 3 photos\./)).toBeInTheDocument()
    expect(screen.getByText(/Available until/)).toBeInTheDocument()
    expect(screen.queryByText(/Live:/)).toBeNull()
    expect(screen.queryByText(/not ready yet/)).toBeNull()
  })
})

describe('A guest’s link page and the phone’s memory of the event link', () => {
  const tokenPath = '/p/tok-asha-aaaaaaaaaaaaaaaa'
  const remember = () => localStorage.setItem('wm-face-del-evt1', JSON.stringify([{ name: 'Asha', phone: '9840033333', token: 'del', gallery: tokenPath }]))
  const openAt = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createMemoryRouter([{ path: '/p/:token', element: <FaceGallery /> }], { initialEntries: [tokenPath] })
    return render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  }
  beforeEach(() => localStorage.clear())

  it('a phone that registered this guest offers "Register someone else", pointing at the form', async () => {
    remember()
    stubGallery({ live: true })
    openAt()
    const link = await screen.findByRole('link', { name: 'Register someone else from this phone' })
    expect(link).toHaveAttribute('href', '/f/evt1?new=1')
  })

  it('a phone that did not register this guest (the link came from WhatsApp elsewhere) offers nothing extra', async () => {
    stubGallery({ live: true })
    openAt()
    expect(await screen.findByText(/Hi Kavin/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Register someone else/ })).toBeNull()
  })

  it('a page that is gone says so, offers "Register again" and the phone stops sending the event link here', async () => {
    remember()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })))
    openAt()
    expect(await screen.findByText('This link has expired')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Register again' })).toHaveAttribute('href', '/f/evt1?new=1')
    await waitFor(() => expect(localStorage.getItem('wm-face-del-evt1')).toBeNull())
  })
})
