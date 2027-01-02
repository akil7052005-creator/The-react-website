import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch, renderPage } from '../../test/render'
import { CreateFolderModal } from './CreateFolderModal'

afterEach(() => vi.unstubAllGlobals())

describe('New Folder', () => {
  it('goes straight to the name: no Photo / Video choice, no Video Folder', () => {
    renderPage(<CreateFolderModal open onClose={() => undefined} selectionId="s1" existing={[]} />)
    expect(screen.getByLabelText(/Folder name/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create Folder' })).toBeInTheDocument()
    expect(screen.queryByText(/Video Folder/)).toBeNull()
    expect(screen.queryByText(/Choose the type of folder/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull()
  })

  it('creates a photo folder', async () => {
    const fetchMock = mockFetch({ status: 201, body: { id: 'f1', name: 'Haldi', type: 'photo', photoCount: 0 } }, { body: {} }, { body: {} })
    const user = userEvent.setup()
    renderPage(<CreateFolderModal open onClose={() => undefined} selectionId="s1" existing={['Mehendi']} />)
    await user.type(screen.getByLabelText(/Folder name/), 'Haldi')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/selections/s1/folders')
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Haldi', type: 'photo' })
  })

  it('refuses a name the event already has', async () => {
    const user = userEvent.setup()
    renderPage(<CreateFolderModal open onClose={() => undefined} selectionId="s1" existing={['Haldi']} />)
    await user.type(screen.getByLabelText(/Folder name/), 'haldi')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('A folder with this name already exists')).toBeInTheDocument()
  })
})
