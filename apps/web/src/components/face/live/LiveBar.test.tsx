import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderPage } from '../../../test/render'
import { LiveBar } from './LiveBar'

const state = vi.hoisted(() => ({ current: null as unknown }))
const resume = vi.hoisted(() => vi.fn())
vi.mock('./liveRunner', () => ({ useLiveState: () => state.current, liveRunner: { resume } }))

const idle = { status: 'idle', projectId: null, folderName: null, sent: 0, resumable: null }

beforeEach(() => {
  state.current = idle
  resume.mockClear()
})

describe('LiveBar (every page of the studio)', () => {
  it('shows nothing when no live folder is involved', () => {
    renderPage(<LiveBar />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says a folder is being watched, with the number sent so far, and links to the Live tab', () => {
    state.current = { ...idle, status: 'watching', projectId: 'p1', folderName: 'Camera', sent: 1234 }
    renderPage(<LiveBar />, '/photo-selection')
    expect(screen.getByRole('status')).toHaveTextContent('Watching the folder “Camera” for live photos · 1,234 sent so far. Keep this tab open.')
    expect(screen.getByRole('link', { name: 'Open Live tab' })).toHaveAttribute('href', '/face-recognition/p1?tab=live')
  })

  it('after a reload that needs the folder allowed again, it offers one click from any page', () => {
    state.current = { ...idle, resumable: { projectId: 'p1', folderName: 'Camera' } }
    renderPage(<LiveBar />, '/photo-selection')
    expect(screen.getByRole('status')).toHaveTextContent('Watching “Camera” stopped when the page was reloaded')
    screen.getByRole('button', { name: 'Continue watching' }).click()
    expect(resume).toHaveBeenCalledTimes(1)
  })

  it('after a reload, the "stopped" bar is on the event it is about, not on another event’s page', () => {
    state.current = { ...idle, resumable: { projectId: 'p1', folderName: 'Camera' } }
    const { unmount } = renderPage(<LiveBar />, '/face-recognition/p2?tab=people')
    expect(screen.queryByRole('status')).toBeNull()
    unmount()
    renderPage(<LiveBar />, '/face-recognition/p1?tab=people')
    expect(screen.getByRole('status')).toHaveTextContent('stopped when the page was reloaded')
  })

  it('stays away from the event’s own Live tab, which says all this itself', () => {
    state.current = { ...idle, status: 'watching', projectId: 'p1', folderName: 'Camera', sent: 3 }
    renderPage(<LiveBar />, '/face-recognition/p1?tab=live')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('is shown on the event’s other tabs', () => {
    state.current = { ...idle, status: 'watching', projectId: 'p1', folderName: 'Camera', sent: 3 }
    renderPage(<LiveBar />, '/face-recognition/p1?tab=people')
    expect(screen.getByRole('status')).toBeInTheDocument()
  })
})
