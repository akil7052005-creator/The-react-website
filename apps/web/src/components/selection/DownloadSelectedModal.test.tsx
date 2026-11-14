import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { SelectionDto } from '@weddyzone/shared'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadSelectedModal } from './DownloadSelectedModal'

const toastError = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn() } }))
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../lib/api', () => ({ api, isApiError: () => false }))

const PERMISSION_MSG = 'Permission needed to copy selected photos'
const selection = { id: 's1', client: { name: 'Priya' }, event: { title: 'Wedding' }, pickedCount: 1 } as unknown as SelectionDto

/** A picked "Originals" folder holding IMG_1.jpg (3 bytes); `written` lists what the copy saves. */
function folder(permission: PermissionState, request: PermissionState = 'granted') {
  const written: string[] = []
  const file = (name: string, path: string[]) => ({
    kind: 'file' as const,
    name,
    getFile: async () => new File([new Uint8Array([1, 2, 3])], name),
    createWritable: async () => ({ write: async () => undefined, close: async () => void written.push([...path, name].join('/')) }),
  })
  const dir = (name: string, path: string[], files: string[]): Record<string, unknown> => {
    const kids = new Map<string, unknown>(files.map((f) => [f, file(f, path)]))
    return {
      kind: 'directory',
      name,
      async *values() {
        yield* kids.values()
      },
      getDirectoryHandle: async (n: string) => {
        if (!kids.has(n)) kids.set(n, dir(n, [...path, n], []))
        return kids.get(n)
      },
      getFileHandle: async (n: string) => {
        if (!kids.has(n)) kids.set(n, file(n, path))
        return kids.get(n)
      },
      queryPermission: async () => permission,
      requestPermission: vi.fn(async () => request),
    }
  }
  return { root: dir('Originals', [], ['IMG_1.jpg']), written }
}

function renderModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <DownloadSelectedModal selection={selection} folders={[]} onClose={() => {}} onDone={() => {}} />
    </QueryClientProvider>,
  )
}

const picker = (impl: () => Promise<unknown>) => vi.stubGlobal('showDirectoryPicker', vi.fn(impl))

beforeEach(() => {
  toastError.mockReset()
  api.get.mockResolvedValue([{ id: 'p1', originalName: 'IMG_1.jpg', folder: null, folderId: null, pickedBy: ['c1'], originalSize: 3, relativePath: null, sha256: null }])
  api.post.mockResolvedValue({})
})
afterEach(() => vi.unstubAllGlobals())

describe('Download Selected → Copy from my computer: the browser’s permission', () => {
  it('says beforehand to click “Edit files” and not to pick the whole Desktop', () => {
    picker(async () => folder('granted').root)
    renderModal()
    expect(screen.getByTestId('edit-files-hint')).toHaveTextContent('When your browser asks to let Wedmanage edit files, click Edit files')
    expect(screen.getByTestId('edit-files-hint')).toHaveTextContent('not the whole Desktop, Documents or Downloads folder')
  })

  it('picker or “Let site edit files?” cancelled: the message says to click “Edit files”', async () => {
    picker(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError')
    })
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastError).toHaveBeenCalledWith(PERMISSION_MSG, expect.objectContaining({ description: expect.stringContaining('click “Edit files” when the browser asks') }))
  })

  it('refused by the browser: the message says how to allow file editing for the site', async () => {
    picker(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError')
    })
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(toastError).toHaveBeenCalledWith(PERMISSION_MSG, expect.objectContaining({ description: expect.stringContaining('Site settings → File editing → Allow') }))
  })

  it('folder allowed straight away: copies without asking again', async () => {
    const f = folder('granted')
    picker(async () => f.root)
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    expect(await screen.findByTestId('copy-summary')).toHaveTextContent('1 copied · 0 not found')
    expect(f.written).toEqual([expect.stringMatching(/^Selected - Priya - Wedding - \d{4}-\d{2}-\d{2}\/IMG_1\.jpg$/)])
    expect(f.root.requestPermission).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('double click while the folder window opens: asked once, no wrong “Permission needed” message', async () => {
    const f = folder('granted')
    let open!: (dir: unknown) => void
    const showPicker = vi.fn(() => new Promise((resolve) => (open = resolve)))
    vi.stubGlobal('showDirectoryPicker', showPicker)
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    fireEvent.click(screen.getByTestId('select-original-folder'))
    expect(showPicker).toHaveBeenCalledTimes(1)
    open(f.root)
    expect(await screen.findByTestId('copy-summary')).toHaveTextContent('1 copied · 0 not found')
    expect(toastError).not.toHaveBeenCalled()
  })

  it('folder picked without the OK to save: “Allow saving here” asks from a new click, then copies', async () => {
    const f = folder('prompt', 'granted')
    picker(async () => f.root)
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    // No permission request without a click, and no error.
    expect(await screen.findByTestId('allow-saving-step')).toHaveTextContent('Your browser needs your OK to save the copy in “Originals”')
    expect(f.root.requestPermission).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('allow-saving'))
    expect(await screen.findByTestId('copy-summary')).toHaveTextContent('1 copied · 0 not found')
    expect(f.root.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    expect(f.written).toHaveLength(1)
  })

  it('“Allow saving here” refused: the message explains, nothing is copied, back to the start', async () => {
    const f = folder('prompt', 'denied')
    picker(async () => f.root)
    renderModal()
    fireEvent.click(screen.getByTestId('select-original-folder'))
    fireEvent.click(await screen.findByTestId('allow-saving'))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(PERMISSION_MSG, expect.objectContaining({ description: expect.stringContaining('File editing') })))
    expect(await screen.findByTestId('select-original-folder')).toBeInTheDocument()
    expect(f.written).toEqual([])
  })
})
