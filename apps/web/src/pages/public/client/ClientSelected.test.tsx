import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientSelectedDto, ClientSelectionDto, MediaItem } from '@weddyzone/shared'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, patch, toast } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), toast: vi.fn() }))
let current: ClientSelectionDto
vi.mock('../../../lib/clientSession', () => ({ clientApi: () => ({ get, patch }), clientFileUrl: (_id: string, url: string) => url }))
vi.mock('sonner', () => ({ toast: Object.assign(toast, { error: vi.fn(), success: vi.fn() }) }))
// The gate (code check, loading the gallery) is not what these tests are about: it just hands the page its gallery.
vi.mock('./ClientParts', async (original) => ({ ...(await original<typeof import('./ClientParts')>()), ClientGate: ({ children }: { children: (s: ClientSelectionDto) => React.ReactNode }) => <>{children(current)}</> }))

import ClientSelected from './ClientSelected'

const item = (id: string, over: Partial<MediaItem> = {}): MediaItem => ({ id, folderId: 'f1', type: 'photo', url: `/full/${id}`, thumbUrl: `/thumb/${id}`, width: null, height: null, selected: true, selectable: true, favorite: false, note: null, downloadUrl: null, ...over })
const picks = (n: number): ClientSelectedDto => ({ groups: [{ folderId: 'f1', folderName: 'Haldi', items: Array.from({ length: n }, (_, i) => item(`p${i + 1}`)) }], total: n })
function gallery(over: Partial<ClientSelectionDto> = {}): ClientSelectionDto {
  return {
    id: 'sel1', code: '123456', eventName: 'Divya & Arun', customerName: 'Divya', studio: { name: 'Golden Hour', logoUrl: null },
    selectionLimit: 1000, status: 'Pending', submittedAt: null, readOnly: false, expiresOn: null,
    counts: { photos: 20, videos: 0, favorites: 0, selected: 7, folders: 1 },
    folders: [{ id: 'f1', name: 'Haldi', type: 'photo', total: 20, selected: 7, cover: null, zipUrl: null }],
    permissions: { select: true, favorites: false, notes: true, download: false, downloadAllFolder: false }, pickIcon: 'heart', showcase: [], ...over,
  } as ClientSelectionDto
}
function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/selection/sel1/selected']}>
        <Routes>
          <Route path="/selection/:eventId/selected" element={<ClientSelected />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  get.mockReset().mockResolvedValue(picks(3))
  patch.mockReset().mockResolvedValue({ item: item('p1', { selected: false }), counts: { selected: 6, favorites: 0 }, folder: { id: 'f1', selected: 6 } })
  toast.mockReset()
  current = gallery()
})

describe('My Selection tab', () => {
  it('says "7 selected", never "of 1000", and explains view vs. remove', async () => {
    renderPage()
    expect(await screen.findByRole('heading', { name: '7 selected' })).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/of\s*1,?000/)
    expect(await screen.findByText('Tap a photo to view it. Tap the X to remove it from your selection.')).toBeInTheDocument()
  })

  it('tapping a photo opens it full size and removes nothing', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'View Haldi photo 1' }))
    const viewer = await screen.findByRole('dialog', { name: 'Photo 1 of 3' })
    expect(within(viewer).getByRole('img', { name: 'Photo 1' })).toHaveAttribute('src', '/full/p1')
    expect(patch).not.toHaveBeenCalled()
    // View only: no heart to un-select from in here, no note box.
    expect(within(viewer).queryByRole('button', { name: /Select photo|Unselect photo/ })).not.toBeInTheDocument()
    expect(within(viewer).queryByLabelText('Add note')).not.toBeInTheDocument()
    // Next / previous / Escape work.
    await user.click(within(viewer).getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('dialog', { name: 'Photo 2 of 3' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()
  })

  it('only the X removes a photo (saved as selected: false, with Undo)', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Remove Haldi photo 1 from your selection' }))
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1))
    expect(patch).toHaveBeenCalledWith('/public/selection/sel1/items/p1', { selected: false })
    expect(toast).toHaveBeenCalledWith('Removed from your selection', expect.objectContaining({ action: expect.objectContaining({ label: 'Undo' }) }))
    // The photo itself is not an X: there is one X per photo and the photo buttons only view.
    expect(screen.getAllByRole('button', { name: /^Remove Haldi photo/ })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: /^View Haldi photo/ })).toHaveLength(3)
  })

  it('a submitted selection can still be viewed but has no X and no remove hint', async () => {
    const user = userEvent.setup()
    current = gallery({ readOnly: true })
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'View Haldi photo 2' }))
    expect(await screen.findByRole('dialog', { name: 'Photo 2 of 3' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()
    expect(screen.getByText('Tap a photo to view it.')).toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()
  })
})
