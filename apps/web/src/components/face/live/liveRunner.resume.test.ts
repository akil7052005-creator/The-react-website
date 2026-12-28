import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirEntryHandle } from '../../selection/localCopy'
import type { StoredLive } from './liveHandleStore'

const store = vi.hoisted(() => ({
  loadLive: vi.fn(),
  loadAnyLive: vi.fn(),
  saveLive: vi.fn(async () => undefined),
  saveLiveCounts: vi.fn(async () => undefined),
  markLiveStopped: vi.fn(async () => undefined),
}))
vi.mock('./liveHandleStore', () => store)
vi.mock('../../../lib/api', () => ({
  api: {
    get: vi.fn(async (url: string) => (url.endsWith('/folders') ? [{ id: 'f1', type: 'photo', name: 'Live photos' }] : [])),
    post: vi.fn(async () => ({})),
  },
  isApiError: () => false,
}))

const counts = { sent: 12, readTotal: 30, addedTotal: 4 }

/** A watched folder with nothing new in it. */
const folder = (permission: PermissionState) =>
  ({
    kind: 'directory',
    name: 'Camera',
    values: async function* () {},
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async () => 'granted' as PermissionState),
  }) as unknown as DirEntryHandle

const record = (handle: DirEntryHandle): StoredLive => ({ projectId: 'p1', handle, name: 'Camera', watching: true, at: Date.now(), counts })

async function fresh() {
  vi.resetModules()
  return (await import('./liveRunner')).liveRunner
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('after a reload the live folder carries on from any page, with the same totals', () => {
  it('nothing was being watched: nothing starts', async () => {
    const runner = await fresh()
    store.loadAnyLive.mockResolvedValue(null)
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().status).toBe('idle')
    expect(runner.getState().resumable).toBeNull()
  })

  it('the browser still allows the folder: watching starts by itself, from the saved totals, and keeps them in the record', async () => {
    const runner = await fresh()
    const handle = folder('granted')
    store.loadAnyLive.mockResolvedValue(record(handle))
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
    store.loadAnyLive.mockResolvedValue(record(handle))
    await runner.checkResume(null, new QueryClient())
    expect(runner.getState().status).toBe('idle')
    expect(runner.getState().resumable).toEqual({ projectId: 'p1', folderName: 'Camera' })
    await runner.resume(new QueryClient())
    expect(runner.getState().status).toBe('watching')
    expect(runner.getState().sent).toBe(12)
    expect(runner.getState().resumable).toBeNull()
    runner.stop()
  })

  it('a start by the studio (new folder) begins at 0', async () => {
    const runner = await fresh()
    await runner.start('p1', folder('granted'), new QueryClient(), false)
    expect(runner.getState().sent).toBe(0)
    expect(store.saveLive).toHaveBeenCalledWith('p1', expect.anything(), undefined)
    runner.stop()
  })

  it('the event’s own page still resumes its own event', async () => {
    const runner = await fresh()
    store.loadLive.mockResolvedValue(record(folder('granted')))
    await runner.checkResume('p1', new QueryClient())
    expect(store.loadLive).toHaveBeenCalledWith('p1')
    expect(store.loadAnyLive).not.toHaveBeenCalled()
    expect(runner.getState().sent).toBe(12)
    runner.stop()
  })
})
