import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirEntryHandle } from '../../selection/localCopy'
import type { StoredLive } from './liveHandleStore'

/** The tab's own note of which event it watches, as a plain variable. */
const tab = vi.hoisted(() => {
  let id: string | null = null
  return {
    get: vi.fn(() => id),
    set: vi.fn((v: string) => {
      id = v
    }),
    clear: vi.fn(() => {
      id = null
    }),
    forget: () => {
      id = null
    },
  }
})
const store = vi.hoisted(() => ({
  loadLive: vi.fn(),
  saveLive: vi.fn(async () => undefined),
  saveLiveCounts: vi.fn(async () => undefined),
  markLiveStopped: vi.fn(async () => undefined),
  watchingInThisTab: tab,
}))
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('./liveHandleStore', () => store)
vi.mock('../../../lib/api', () => ({ api, isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'status' in e }))

const counts = { sent: 12, readTotal: 30, addedTotal: 4 }
const notFound = { status: 404, message: 'Face Recognition event not found' }

/** A watched folder with nothing new in it. */
const folder = (permission: PermissionState) =>
  ({
    kind: 'directory',
    name: 'Camera',
    values: async function* () {},
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => 'granted' as PermissionState),
  }) as unknown as DirEntryHandle

const record = (handle: DirEntryHandle, projectId = 'p1'): StoredLive => ({ projectId, handle, name: 'Camera', watching: true, at: Date.now(), counts })

async function fresh() {
  vi.resetModules()
  return (await import('./liveRunner')).liveRunner
}

beforeEach(() => {
  vi.clearAllMocks()
  tab.forget()
  store.loadLive.mockReset()
  // The event exists; the folders are there.
  api.get.mockReset()
  api.get.mockImplementation(async (url: string) => (url.endsWith('/folders') ? [{ id: 'f1', type: 'photo', name: 'Live photos' }] : []))
  api.post.mockReset()
  api.post.mockResolvedValue({})
})
afterEach(() => vi.unstubAllGlobals())

describe('after this tab was reloaded while watching, the live folder carries on from any page, with the same totals', () => {
  it('this tab never watched anything: a folder remembered from an earlier visit is not touched, offered or started', async () => {
    const runner = await fresh()
    store.loadLive.mockResolvedValue(record(folder('granted')))
    await runner.checkResume(null, new QueryClient())
    await runner.checkResume('p1', new QueryClient())
    expect(runner.getState().status).toBe('idle')
    expect(runner.getState().resumable).toBeNull()
    expect(store.loadLive).not.toHaveBeenCalled()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('the browser still allows the folder: watching starts by itself, from the saved totals, and keeps them in the record', async () => {
    const runner = await fresh()
    const handle = folder('granted')
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(handle))
    await runner.checkResume(null, new QueryClient())
    const s = runner.getState()
    expect(s.status).toBe('watching')
    expect(s.projectId).toBe('p1')
    expect(s.sent).toBe(12)
    expect(s.readTotal).toBe(30)
    expect(s.addedTotal).toBe(4)
    // The record is written again with the totals, so a second reload still carries on from them.
    expect(store.saveLive).toHaveBeenCalledWith('p1', handle, counts)
    runner.stop()
  })

  it('the browser wants the folder allowed again: a bar offers one click, and the click carries on from the same totals', async () => {
    const runner = await fresh()
    const handle = folder('prompt')
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(handle))
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().status).toBe('idle')
    expect(runner.getState().resumable).toEqual({ projectId: 'p1', folderName: 'Camera' })
    await runner.resume(new QueryClient())
    expect(runner.getState().status).toBe('watching')
    expect(runner.getState().sent).toBe(12)
    expect(runner.getState().resumable).toBeNull()
    runner.stop()
  })

  it('a start by the studio (new folder) begins at 0 and makes this tab the one that carries on after a reload', async () => {
    const runner = await fresh()
    await runner.start('p1', folder('granted'), new QueryClient(), false)
    expect(runner.getState().sent).toBe(0)
    expect(store.saveLive).toHaveBeenCalledWith('p1', expect.anything(), undefined)
    expect(tab.get()).toBe('p1')
    runner.stop()
  })

  it('the event’s own page resumes its own event, and only that one', async () => {
    const runner = await fresh()
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(folder('granted')))
    await runner.checkResume('p1', new QueryClient())
    expect(store.loadLive).toHaveBeenCalledWith('p1')
    expect(runner.getState().sent).toBe(12)
    runner.stop()

    // Another event's page, in a tab that watched p1, does nothing about p1.
    const other = await fresh()
    tab.set('p1')
    store.loadLive.mockClear()
    await other.checkResume('p2', new QueryClient())
    expect(store.loadLive).not.toHaveBeenCalled()
    expect(other.getState().status).toBe('idle')
  })

  it('Stop is final: this tab no longer carries anything on, and the folder is marked stopped', async () => {
    const runner = await fresh()
    await runner.start('p1', folder('granted'), new QueryClient(), false)
    runner.stop()
    expect(tab.get()).toBeNull()
    await vi.waitFor(() => expect(store.markLiveStopped).toHaveBeenCalledWith('p1'))
  })
})

describe('what is left behind when watching never really started, or the event is gone', () => {
  it('the event was deleted while this tab watched it: nothing is offered or started, and the folder is forgotten', async () => {
    const runner = await fresh()
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(folder('prompt')))
    api.get.mockImplementation(async (url: string) => {
      if (url === '/face-recognition/p1') throw notFound
      return []
    })
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().resumable).toBeNull()
    expect(runner.getState().status).toBe('idle')
    expect(tab.get()).toBeNull()
    await vi.waitFor(() => expect(store.markLiveStopped).toHaveBeenCalledWith('p1'))
  })

  it('a network hiccup while asking is not "gone": the folder is still offered', async () => {
    const runner = await fresh()
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(folder('prompt')))
    api.get.mockImplementation(async (url: string) => {
      if (url === '/face-recognition/p1') throw new Error('Network error')
      return []
    })
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().resumable).toEqual({ projectId: 'p1', folderName: 'Camera' })
    expect(store.markLiveStopped).not.toHaveBeenCalled()
  })

  it('a first start that cannot start leaves nothing behind: a reload does not bring it back', async () => {
    const runner = await fresh()
    api.get.mockRejectedValue({ status: 500, message: 'Server is busy' })
    await runner.start('p1', folder('granted'), new QueryClient(), true)
    expect(runner.getState().status).toBe('idle')
    expect(runner.getState().notice?.kind).toBe('error')
    expect(tab.get()).toBeNull()
    await vi.waitFor(() => expect(store.markLiveStopped).toHaveBeenCalledWith('p1'))
  })

  it('a carry-on after a reload that cannot start (no internet) stays remembered, so the next reload tries again', async () => {
    const runner = await fresh()
    tab.set('p1')
    store.loadLive.mockResolvedValue(record(folder('granted')))
    api.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/folders')) throw { status: 0, message: 'Network error' }
      return []
    })
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().status).toBe('idle')
    expect(tab.get()).toBe('p1')
    expect(store.markLiveStopped).not.toHaveBeenCalled()
  })
})
