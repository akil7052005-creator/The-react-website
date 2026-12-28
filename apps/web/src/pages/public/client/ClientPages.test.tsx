import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientItemsPage, ClientSelectionDto, MediaItem } from '@weddyzone/shared'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, patch, toastError } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), toastError: vi.fn() }))
let current: ClientSelectionDto
vi.mock('../../../lib/clientSession', () => ({ clientApi: () => ({ get, patch }), clientFileUrl: (_id: string, url: string) => url }))
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('../../../components/reviews/ReviewPrompts', () => ({ CustomerReviewPrompt: () => null }))
// The gate (code check, loading the gallery) is not what these tests are about: it just hands the page its gallery.
vi.mock('./ClientParts', async (original) => ({ ...(await original<typeof import('./ClientParts')>()), ClientGate: ({ children }: { children: (s: ClientSelectionDto) => React.ReactNode }) => <>{children(current)}</> }))

import ClientEvent from './ClientEvent'
import ClientFolder from './ClientFolder'
import { clientKey } from './ClientParts'

const folder = (id: string, name: string) => ({ id, name, type: 'photo' as const, total: 4, selected: 0, cover: null, zipUrl: null })
/** What a gallery looks like to the customer: Pro by default; `vip` is how the server describes VIP (tick pick + favourites switched on). */
function gallery(over: Partial<ClientSelectionDto> = {}, vip = false): ClientSelectionDto {
  return {
    id: 'sel1',
    code: '123456',
    eventName: 'Divya & Arun',
    customerName: 'Divya',
    studio: { name: 'Golden Hour', logoUrl: null },
    selectionLimit: 1000,
    status: 'Pending',
    submittedAt: null,
    readOnly: false,
    expiresOn: null,
    counts: { photos: 4, videos: 0, favorites: vip ? 1 : 0, selected: 0, folders: 1 },
    folders: [folder('f1', 'Wedding')],
    permissions: { select: true, favorites: vip, notes: false, download: false, downloadAllFolder: false },
    pickIcon: vip ? 'tick' : 'heart',
    showcase: [],
    ...over,
  } as ClientSelectionDto
}
const item = (id: string, over: Partial<MediaItem> = {}): MediaItem => ({ id, folderId: 'f1', type: 'photo', url: `/u/${id}`, thumbUrl: `/u/${id}`, width: null, height: null, selected: false, selectable: true, favorite: false, note: null, downloadUrl: null, ...over })

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // The gate normally loads the gallery into the cache; the folder page reads its counts and limit from there.
  qc.setQueryData(clientKey(current.id), current)
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/selection/:eventId" element={<ClientEvent />} />
          <Route path="/selection/:eventId/folders/:folderId" element={<ClientFolder />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const stats = () => [...document.querySelectorAll('.cp-stat')].map((s) => [s.querySelector('span')?.textContent, s.querySelector('strong')?.textContent])

beforeEach(() => {
  get.mockReset()
  patch.mockReset()
  toastError.mockReset()
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} unobserve() {} })
})

describe('Customer event page: the stat cards', () => {
  it('one default album and no videos: only Total Photos and Selected', () => {
    current = gallery()
    renderAt('/selection/sel1')
    expect(stats()).toEqual([['Total Photos', '4'], ['Selected', '0']])
  })

  it('more than one album shows Albums; at least one video shows Videos; both show all four', () => {
    current = gallery({ counts: { photos: 4, videos: 0, favorites: 0, selected: 0, folders: 2 }, folders: [folder('f1', 'Haldi'), folder('f2', 'Wedding')] })
    const first = renderAt('/selection/sel1')
    expect(stats().map((s) => s[0])).toEqual(['Total Photos', 'Selected', 'Albums'])
    expect(stats()[2]).toEqual(['Albums', '2'])
    first.unmount()

    current = gallery({ counts: { photos: 4, videos: 3, favorites: 0, selected: 0, folders: 1 } })
    const second = renderAt('/selection/sel1')
    expect(stats()).toEqual([['Total Photos', '4'], ['Selected', '0'], ['Videos', '3']])
    second.unmount()

    current = gallery({ counts: { photos: 4, videos: 3, favorites: 0, selected: 0, folders: 3 } })
    renderAt('/selection/sel1')
    expect(stats().map((s) => s[0])).toEqual(['Total Photos', 'Selected', 'Albums', 'Videos'])
  })

  it('"Selected" is the plain count, never "/ limit", whatever limit the event has (and with no limit at all)', () => {
    current = gallery({ selectionLimit: 1000, counts: { photos: 4, videos: 0, favorites: 0, selected: 8, folders: 1 } })
    const first = renderAt('/selection/sel1')
    expect(stats()[1]).toEqual(['Selected', '8'])
    expect(document.querySelector('.cp-stat strong small')).toBeNull()
    expect(document.body.textContent).not.toMatch(/\/\s*1,000/)
    first.unmount()
    current = gallery({ selectionLimit: null })
    renderAt('/selection/sel1')
    expect(stats()[1]).toEqual(['Selected', '0'])
  })
})

describe('Customer folder page: the heart is the one control, on every plan', () => {
  const page = (items: MediaItem[]): ClientItemsPage => ({ items, total: items.length, page: 1, hasMore: false })

  it.each([
    ['Free trial / Pro', false],
    ['VIP', true],
  ])('%s: one heart button per photo (no check circle, no favourite heart), filled red when selected', async (_plan, vip) => {
    current = gallery({ counts: { photos: 2, videos: 0, favorites: vip ? 1 : 0, selected: 1, folders: 1 } }, vip)
    get.mockResolvedValue(page([item('a', { selected: true, favorite: vip }), item('b')]))
    renderAt('/selection/sel1/folders/f1')
    const tiles = await screen.findAllByTestId('cp-tile')
    expect(tiles).toHaveLength(2)
    for (const t of tiles) {
      const buttons = within(t).getAllByRole('button').filter((b) => b.classList.contains('cp-round'))
      expect(buttons).toHaveLength(1)
      expect(buttons[0]).toHaveClass('cp-pick-heart')
      expect(t.querySelector('.cp-check, .bi-check-lg')).toBeNull()
    }
    // Selected: a filled heart; not selected: an outline heart.
    expect(within(tiles[0]!).getByRole('button', { name: 'Unselect photo' })).toHaveClass('on')
    expect(tiles[0]!.querySelector('.bi-heart-fill')).not.toBeNull()
    expect(within(tiles[1]!).getByRole('button', { name: 'Select photo' })).not.toHaveClass('on')
    expect(tiles[1]!.querySelector('.bi-heart')).not.toBeNull()
    // No favourites anywhere: no button, no count in the top bar.
    expect(screen.queryByRole('button', { name: /favourite/i })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/favou?rite/i)
    expect(document.querySelector('.cp-bar-selected .bi-heart-fill')).not.toBeNull()
    expect(document.querySelector('.cp-bar-selected')).toHaveTextContent('1 Selected Photos')
  })

  it('tapping the heart saves only "selected" (nothing about favourites), and tapping again takes it back', async () => {
    const user = userEvent.setup()
    current = gallery({}, true)
    get.mockResolvedValue(page([item('a'), item('b')]))
    patch.mockImplementation(async (_url: string, body: { selected?: boolean }) => ({ item: item('a', { selected: body.selected === true }), counts: { selected: body.selected ? 1 : 0, favorites: 0 }, folder: { id: 'f1', selected: body.selected ? 1 : 0 } }))
    renderAt('/selection/sel1/folders/f1')
    const tiles = await screen.findAllByTestId('cp-tile')
    await user.click(within(tiles[0]!).getByRole('button', { name: 'Select photo' }))
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1))
    expect(patch).toHaveBeenLastCalledWith('/public/selection/sel1/items/a', { selected: true })
    await user.click(await within(screen.getAllByTestId('cp-tile')[0]!).findByRole('button', { name: 'Unselect photo' }))
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2))
    expect(patch).toHaveBeenLastCalledWith('/public/selection/sel1/items/a', { selected: false })
  })

  it('the selection limit is still enforced: past it the heart refuses with a message and saves nothing', async () => {
    const user = userEvent.setup()
    current = gallery({ selectionLimit: 1, counts: { photos: 2, videos: 0, favorites: 0, selected: 1, folders: 1 } })
    get.mockResolvedValue(page([item('a', { selected: true }), item('b')]))
    renderAt('/selection/sel1/folders/f1')
    const tiles = await screen.findAllByTestId('cp-tile')
    await user.click(within(tiles[1]!).getByRole('button', { name: 'Select photo' }))
    expect(toastError).toHaveBeenCalledWith('You can select up to 1 photos')
    expect(patch).not.toHaveBeenCalled()
  })

  it('a submitted gallery shows the hearts but they cannot be changed', async () => {
    current = gallery({ readOnly: true })
    get.mockResolvedValue(page([item('a')]))
    renderAt('/selection/sel1/folders/f1')
    const tiles = await screen.findAllByTestId('cp-tile')
    expect(within(tiles[0]!).getByRole('button', { name: 'Select photo' })).toBeDisabled()
  })
})
