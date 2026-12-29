import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DirEntryHandle } from '../../selection/localCopy'

/** A very small in-memory stand-in for the browser's database: just what liveHandleStore uses. */
function fakeIndexedDB() {
  const data = new Map<string, { projectId: string }>()
  const later = (fn: () => void) => void setTimeout(fn, 0)
  const request = <T,>(run: () => T) => {
    const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {}
    later(() => {
      req.result = run()
      req.onsuccess?.()
    })
    return req
  }
  const objectStore = {
    put: (v: { projectId: string }) => request(() => (data.set(v.projectId, v), v.projectId)),
    get: (k: string) => request(() => data.get(k)),
    getAll: () => request(() => [...data.values()]),
    openCursor: () => {
      const keys = [...data.keys()]
      let i = 0
      const req: { result: unknown; onsuccess?: () => void } = { result: null }
      const step = () =>
        later(() => {
          const key = keys[i++]
          req.result = key === undefined ? null : { value: data.get(key), delete: () => void data.delete(key), continue: step }
          req.onsuccess?.()
        })
      step()
      return req
    },
  }
  return {
    data,
    open: () => {
      const req: { result: unknown; onsuccess?: () => void; onupgradeneeded?: () => void } = { result: null }
      req.result = { createObjectStore: () => undefined, transaction: () => ({ objectStore: () => objectStore }) }
      later(() => {
        req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  }
}

const folder = (name: string) => ({ kind: 'directory', name }) as unknown as DirEntryHandle
const counts = { sent: 12, readTotal: 30, addedTotal: 4 }

async function load() {
  vi.resetModules()
  const db = fakeIndexedDB()
  vi.stubGlobal('indexedDB', { open: db.open })
  return { db, store: await import('./liveHandleStore') }
}

beforeEach(() => vi.useRealTimers())
afterEach(() => vi.unstubAllGlobals())

describe('the remembered live folder keeps its totals, so a reload carries on from the same numbers', () => {
  it('saves the totals with the folder and gives them back', async () => {
    const { store } = await load()
    await store.saveLive('p1', folder('Camera'), counts)
    expect((await store.loadLive('p1'))?.counts).toEqual(counts)
    await store.saveLiveCounts('p1', { sent: 40, readTotal: 90, addedTotal: 7 })
    expect((await store.loadLive('p1'))?.counts).toEqual({ sent: 40, readTotal: 90, addedTotal: 7 })
    expect((await store.loadLive('p1'))?.name).toBe('Camera')
  })

  it('a record from before has no totals (they start from 0)', async () => {
    const { store } = await load()
    await store.saveLive('p1', folder('Camera'))
    expect((await store.loadLive('p1'))?.counts).toBeUndefined()
  })

  it('Stop is never undone: totals are not written once watching was stopped', async () => {
    const { store } = await load()
    await store.saveLive('p1', folder('Camera'), counts)
    await store.markLiveStopped('p1')
    await store.saveLiveCounts('p1', { sent: 99, readTotal: 99, addedTotal: 99 })
    expect(await store.loadLive('p1')).toBeNull()
  })

  it('without a browser database nothing is remembered and nothing breaks', async () => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', undefined)
    const store = await import('./liveHandleStore')
    await store.saveLive('p1', folder('Camera'), counts)
    await store.saveLiveCounts('p1', counts)
    expect(await store.loadLive('p1')).toBeNull()
  })
})

describe('which event this tab is watching (what a reload may carry on)', () => {
  it('is kept by the tab itself: set, read back, cleared', async () => {
    const { store } = await load()
    expect(store.watchingInThisTab.get()).toBeNull()
    store.watchingInThisTab.set('p1')
    expect(store.watchingInThisTab.get()).toBe('p1')
    // A folder remembered by the browser says nothing about this tab: it can be there for weeks, the tab's own note is not.
    await store.saveLive('p2', folder('Camera'))
    expect(store.watchingInThisTab.get()).toBe('p1')
    store.watchingInThisTab.clear()
    expect(store.watchingInThisTab.get()).toBeNull()
  })

  it('a browser that cannot keep it just remembers nothing', async () => {
    const { store } = await load()
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    })
    expect(() => store.watchingInThisTab.set('p1')).not.toThrow()
    expect(store.watchingInThisTab.get()).toBeNull()
    expect(() => store.watchingInThisTab.clear()).not.toThrow()
  })
})
