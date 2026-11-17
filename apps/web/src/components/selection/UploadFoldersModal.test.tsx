import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UploadFoldersModal } from './UploadFoldersModal'

vi.mock('./upload/uploadStore', async (orig) => ({
  ...(await orig<typeof import('./upload/uploadStore')>()),
  uploadStore: { get: vi.fn(async () => null), clear: vi.fn(async () => undefined) },
}))
vi.mock('./upload/copyPool', () => ({ copiesOf: vi.fn(), stopCopyPool: vi.fn(), uploadConcurrency: () => 1 }))

afterEach(() => vi.unstubAllGlobals())

const limits = { planName: 'Pro', maxFilesPerUpload: 2000, maxPhotoMb: 100, concurrency: 4 }

function photo(path: string, size = 2048) {
  const f = new File([new Uint8Array(size)], path.split('/').pop()!, { type: 'image/jpeg' })
  Object.defineProperty(f, 'webkitRelativePath', { value: path })
  return f
}

function renderModal() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(limits), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  )
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <UploadFoldersModal open onClose={() => {}} selectionId="s1" folders={[]} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByTestId('folder-input'), {
    target: { files: [photo('Wedding/Haldi/a.jpg'), photo('Wedding/Haldi/b.jpg'), photo('Wedding/Reception/c.jpg')] },
  })
}

describe('UploadFoldersModal: remove before uploading', () => {
  it('an X removes a whole folder', async () => {
    renderModal()
    const box = screen.getByTestId('selected-folders')
    expect(await within(box).findByText('Haldi')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Haldi' }))
    expect(within(box).queryByText('Haldi')).not.toBeInTheDocument()
    expect(within(box).getByText('Reception')).toBeInTheDocument()
  })

  it('an X removes one photo; removing the last photo removes the folder', async () => {
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Show photos in Haldi' }))
    const list = screen.getByRole('list', { name: 'Photos in Haldi' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.jpg' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Remove b.jpg' }))
    expect(within(screen.getByTestId('selected-folders')).queryByText('Haldi')).not.toBeInTheDocument()
  })

  it('the Delete key removes a focused folder card', async () => {
    renderModal()
    const box = screen.getByTestId('selected-folders')
    await within(box).findByText('Haldi')
    fireEvent.keyDown(screen.getByLabelText(/^Haldi, 2 photos/), { key: 'Delete' })
    expect(within(box).queryByText('Haldi')).not.toBeInTheDocument()
  })

  it('Clear all empties the list and Start Upload is disabled', async () => {
    renderModal()
    fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }))
    expect(within(screen.getByTestId('selected-folders')).queryByText('Reception')).not.toBeInTheDocument()
    expect(screen.getByTestId('start-upload')).toBeDisabled()
  })
})

describe('UploadFoldersModal: a folder already in the event (e.g. an upload that failed part way)', () => {
  const haldi = { id: 'f1', name: 'Haldi', position: 0, photoCount: 1, pickedCount: 0, videoCount: 0, type: 'photo' as const }

  /** The event has Haldi with a.jpg; `uploaded` lists the photos the API returns for it. */
  function pickInto(uploaded: { originalName: string; relativePath: string; originalSize: number }[], files: File[]) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = String(url).includes('/photos') ? uploaded.map((p, i) => ({ id: `p${i}`, folderId: 'f1', pickedBy: [], ...p })) : limits
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }),
    )
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <UploadFoldersModal open onClose={() => {}} selectionId="s1" folders={[haldi]} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.change(screen.getByTestId('folder-input'), { target: { files } })
  }

  it('is added, not refused: only the photos not uploaded yet, marked as going into the existing folder', async () => {
    pickInto([{ originalName: 'a.jpg', relativePath: 'Wedding/Haldi/a.jpg', originalSize: 2048 }], [
      photo('Wedding/Haldi/a.jpg'),
      photo('Wedding/Haldi/b.jpg'),
      photo('Wedding/Reception/c.jpg'),
    ])
    const box = screen.getByTestId('selected-folders')
    const row = (await within(box).findByLabelText(/^Haldi, 1 photos/)) as HTMLElement
    expect(within(row).getByTestId('adds-to-existing')).toHaveTextContent('1 already uploaded')
    expect(within(box).getByLabelText(/^Reception, 1 photos/)).toBeInTheDocument()
    expect(screen.getByTestId('start-upload')).toBeEnabled()
  })

  it('an empty folder left by a failed upload takes all the photos again', async () => {
    pickInto([], [photo('Haldi/a.jpg'), photo('Haldi/b.jpg')])
    const row = (await within(screen.getByTestId('selected-folders')).findByLabelText(/^Haldi, 2 photos/)) as HTMLElement
    expect(within(row).getByTestId('adds-to-existing')).toHaveTextContent('Adds to existing folder')
  })

  it('everything already uploaded: says so and adds nothing', async () => {
    const info = vi.spyOn(toast, 'info')
    pickInto([{ originalName: 'a.jpg', relativePath: 'Haldi/a.jpg', originalSize: 2048 }], [photo('Haldi/a.jpg')])
    await vi.waitFor(() => expect(info).toHaveBeenCalledWith('The photo in Haldi is already uploaded', expect.anything()))
    expect(screen.getByText('Albums (0)')).toBeInTheDocument()
    expect(screen.getByTestId('start-upload')).toBeDisabled()
  })
})
