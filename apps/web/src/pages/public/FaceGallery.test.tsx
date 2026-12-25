import { screen } from '@testing-library/react'
import type { FaceGalleryDto } from '@weddyzone/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
