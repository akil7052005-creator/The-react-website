import type { UploadSign } from '@weddyzone/shared'
import { describe, expect, it, vi } from 'vitest'
import { Undecodable, type Copies } from './copies'
import { COPIES_AHEAD, etaLabel, PUT_RETRY_DELAYS_MS, STOP_AFTER_UNREACHABLE, UNREACHABLE_MESSAGE, UploadQueue, type QueueDeps, type QueueItem } from './uploadQueue'

const blob = (n: number) => new Blob([new Uint8Array(n)])
const copies = (name: string): Copies => ({ preview: blob(300), thumb: blob(30), format: 'webp', originalWidth: 6000, originalHeight: 4000, sha256: name.padEnd(64, '0').slice(0, 64) })
const item = (name: string, extra: Partial<QueueItem> = {}): QueueItem => ({ key: `Haldi/${name}|10|1`, file: new File(['x'], name), relativePath: `Haldi/${name}`, ...extra })

/** A fake backend: signs, takes PUTs, records completes. */
function fakeDeps(over: Partial<QueueDeps> = {}) {
  const signed: UploadSign[] = []
  const puts: string[] = []
  const completed: string[] = []
  const sleeps: number[] = []
  let n = 0
  const deps: QueueDeps = {
    copies: async (f) => copies(f.name),
    sign: async (b) => {
      signed.push(b)
      const photoId = b.photoId ?? `p${++n}`
      return { duplicate: false, photoId, preview: { key: 'k', url: `prev-${photoId}-${signed.length}`, headers: {}, expiresAt: '' }, thumb: { key: 'k', url: `thumb-${photoId}-${signed.length}`, headers: {}, expiresAt: '' } }
    },
    complete: async (b) => {
      completed.push(b.photoId)
      return { id: b.photoId, existing: false }
    },
    put: async (url) => {
      puts.push(url)
    },
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    ...over,
  }
  return { deps, signed, puts, completed, sleeps }
}

describe('UploadQueue', () => {
  it('makes copies, signs, PUTs preview + thumbnail, then completes each photo', async () => {
    const f = fakeDeps()
    const items = [item('a.jpg'), item('b.jpg'), item('c.CR2')]
    const results: string[] = []
    const q = new UploadQueue({ selectionId: 's1', items, concurrency: 2, deps: f.deps, onItem: (r) => results.push(r.outcome) })
    await q.run()
    expect(results).toEqual(['uploaded', 'uploaded', 'uploaded'])
    expect(f.completed).toHaveLength(3)
    expect(f.puts.filter((u) => u.startsWith('prev-'))).toHaveLength(3)
    expect(f.puts.filter((u) => u.startsWith('thumb-'))).toHaveLength(3)
    expect(f.signed[0]).toMatchObject({ selectionId: 's1', relativePath: 'Haldi/a.jpg', originalName: 'a.jpg', format: 'webp', previewSize: 300, thumbSize: 30, originalWidth: 6000 })
    expect(q.state).toMatchObject({ done: 3, uploaded: 3, skipped: 0, failed: 0 })
  })

  it('retries a failed PUT after 1 s, 3 s and 9 s, then gives up on that photo only', async () => {
    let fails = 0
    const f = fakeDeps({
      put: async (url) => {
        if (url.startsWith('prev-p1')) {
          fails++
          throw { status: 0 }
        }
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg'), item('b.jpg')], concurrency: 1, deps: f.deps })
    await q.run()
    expect(fails).toBe(4)
    expect(f.sleeps.slice(0, 3)).toEqual(PUT_RETRY_DELAYS_MS)
    expect(q.state).toMatchObject({ uploaded: 1, failed: 1 })
  })

  it('storage unreachable: stops after 5 photos in a row fail with a network error, with a clear message', async () => {
    const f = fakeDeps({
      put: async () => {
        throw { status: 0, message: 'Network error' }
      },
    })
    const items = Array.from({ length: 40 }, (_, i) => item(`IMG_${i}.jpg`))
    const q = new UploadQueue({ selectionId: 's', items, concurrency: 1, deps: f.deps })
    const outcome = await q.run()
    expect(outcome.stopped).toMatchObject({ code: 'UNREACHABLE', message: UNREACHABLE_MESSAGE })
    expect(UNREACHABLE_MESSAGE).toMatch(/aren’t getting through/)
    // Five photos tried (each with its retries), the other 35 left for "Retry failed".
    expect(q.state).toMatchObject({ done: STOP_AFTER_UNREACHABLE, failed: STOP_AFTER_UNREACHABLE, uploaded: 0 })
  })

  it('a photo that uploads resets the count: scattered network failures never stop the upload', async () => {
    const f = fakeDeps({
      put: async (url) => {
        // Every other photo fails all its tries.
        const id = Number(url.split('-')[1].slice(1))
        if (id % 2 === 0) throw { status: 0, message: 'Network error' }
      },
    })
    const items = Array.from({ length: 20 }, (_, i) => item(`IMG_${i}.jpg`))
    const q = new UploadQueue({ selectionId: 's', items, concurrency: 1, deps: f.deps })
    const outcome = await q.run()
    expect(outcome.stopped).toBeNull()
    expect(q.state).toMatchObject({ done: 20, uploaded: 10, failed: 10 })
  })

  it('failures that aren’t network errors (a refused photo) don’t stop the upload', async () => {
    const f = fakeDeps({
      complete: async () => {
        throw { status: 422, message: 'Larger than 2 MB' }
      },
    })
    const items = Array.from({ length: 8 }, (_, i) => item(`IMG_${i}.jpg`))
    const q = new UploadQueue({ selectionId: 's', items, concurrency: 1, deps: f.deps })
    const outcome = await q.run()
    expect(outcome.stopped).toBeNull()
    expect(q.state).toMatchObject({ done: 8, failed: 8 })
  })

  it('asks for a fresh link when the old one expired (403) and keeps the same photo id', async () => {
    let first = true
    const f = fakeDeps({
      put: async () => {
        if (first) {
          first = false
          throw { status: 403 }
        }
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg')], concurrency: 1, deps: f.deps })
    await q.run()
    expect(f.signed).toHaveLength(2)
    expect(f.signed[1].photoId).toBe('p1')
    expect(f.completed).toEqual(['p1'])
  })

  it('skips duplicates and photos that cannot be read, with a reason', async () => {
    const reasons: string[] = []
    const f = fakeDeps({
      copies: async (file) => {
        if (file.name === 'broken.jpg') throw new Undecodable()
        return copies(file.name)
      },
      sign: async () => ({ duplicate: true, photoId: 'old' }) as never,
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('broken.jpg'), item('dup.jpg')], concurrency: 1, deps: f.deps, onItem: (r) => r.outcome === 'skipped' && reasons.push(r.reason) })
    await q.run()
    expect(reasons).toEqual(['This photo could not be read', 'Already uploaded'])
    expect(q.state).toMatchObject({ skipped: 2, uploaded: 0 })
  })

  it('a resumed file reuses its photo id', async () => {
    const f = fakeDeps()
    await new UploadQueue({ selectionId: 's', items: [item('a.jpg', { photoId: 'earlier' })], concurrency: 1, deps: f.deps }).run()
    expect(f.signed[0].photoId).toBe('earlier')
    expect(f.completed).toEqual(['earlier'])
  })

  it('re-uploads a copy the server reports missing, once', async () => {
    let tries = 0
    const f = fakeDeps({
      complete: async (b) => {
        if (tries++ === 0) throw { status: 409, code: 'CONFLICT', details: { missing: 'thumb' } }
        return { id: b.photoId, existing: false }
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg')], concurrency: 1, deps: f.deps })
    await q.run()
    expect(f.puts.filter((u) => u.startsWith('thumb-'))).toHaveLength(2)
    expect(q.state.uploaded).toBe(1)
  })

  it('a plan limit stops the whole upload with the server’s message', async () => {
    const f = fakeDeps({
      sign: async () => {
        throw { status: 402, code: 'PLAN_LIMIT', message: 'Event photo limit reached', details: { resource: 'photos' } }
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg'), item('b.jpg'), item('c.jpg')], concurrency: 1, deps: f.deps })
    const out = await q.run()
    expect(out.stopped?.message).toBe('Event photo limit reached')
    expect(out.stopped?.code).toBe('PLAN_LIMIT')
    expect(q.state.done).toBe(0)
  })

  it('pauses while offline and continues when back online', async () => {
    let online = false
    let back: () => void = () => {}
    const f = fakeDeps({ isOnline: () => online, waitOnline: () => new Promise<void>((r) => (back = r)) })
    const states: boolean[] = []
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg')], concurrency: 1, deps: f.deps, onProgress: (p) => states.push(p.offline) })
    const done = q.run()
    await vi.waitFor(() => expect(states).toContain(true))
    expect(f.completed).toEqual([])
    online = true
    back()
    await done
    expect(f.completed).toHaveLength(1)
    expect(q.state.offline).toBe(false)
  })

  it('pause holds new photos; cancel stops', async () => {
    const f = fakeDeps()
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg'), item('b.jpg')], concurrency: 1, deps: f.deps })
    q.pause()
    const run = q.run()
    await new Promise((r) => setTimeout(r, 10))
    expect(f.signed).toHaveLength(0)
    q.cancel()
    expect((await run).cancelled).toBe(true)
  })

  it('PUTs the preview and the thumbnail together, not one after the other', async () => {
    const started: string[] = []
    const release: (() => void)[] = []
    const f = fakeDeps({
      put: (url) => {
        started.push(url.split('-')[0])
        return new Promise<void>((r) => release.push(r))
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg')], concurrency: 1, deps: f.deps })
    const run = q.run()
    await vi.waitFor(() => expect(started).toEqual(['prev', 'thumb'])) // both going before either has finished
    release.forEach((r) => r())
    await run
    expect(f.completed).toEqual(['p1'])
  })

  it('a failed copy does not leave the other one running: the photo fails once both have finished', async () => {
    const f = fakeDeps({
      put: async (url) => {
        if (url.startsWith('prev-')) throw { status: 422, message: 'Refused' }
      },
    })
    const q = new UploadQueue({ selectionId: 's', items: [item('a.jpg'), item('b.jpg')], concurrency: 1, deps: f.deps })
    await q.run()
    expect(q.state).toMatchObject({ done: 2, failed: 2, uploaded: 0 })
    expect(f.completed).toEqual([])
  })

  it('makes the next photos’ copies while the first is still uploading, but only a few ahead', async () => {
    const made: string[] = []
    let release: () => void = () => {}
    const f = fakeDeps({
      copies: async (file) => {
        made.push(file.name)
        return copies(file.name)
      },
      put: () => new Promise<void>((r) => (release = r)),
    })
    const items = Array.from({ length: 30 }, (_, i) => item(`IMG_${i}.jpg`))
    const q = new UploadQueue({ selectionId: 's', items, concurrency: 1, deps: f.deps })
    void q.run()
    await vi.waitFor(() => expect(made.length).toBeGreaterThan(1))
    // Photo 0 is stuck uploading; 1..COPIES_AHEAD have their copies made, no more.
    expect(made).toEqual(items.slice(0, COPIES_AHEAD + 1).map((i) => i.file.name))
    q.cancel()
    release()
  })

  it('photos still finish in a clean order and each copy is made only once', async () => {
    const made: string[] = []
    const f = fakeDeps({
      copies: async (file) => {
        made.push(file.name)
        return copies(file.name)
      },
    })
    const items = Array.from({ length: 25 }, (_, i) => item(`IMG_${i}.jpg`))
    const q = new UploadQueue({ selectionId: 's', items, concurrency: 4, deps: f.deps })
    await q.run()
    expect(q.state).toMatchObject({ done: 25, uploaded: 25 })
    expect([...made].sort()).toEqual(items.map((i) => i.file.name).sort())
    expect(new Set(made).size).toBe(25)
  })

  it('formats the time left', () => {
    expect(etaLabel(null)).toBe('')
    expect(etaLabel(42)).toBe('~40 s left')
    expect(etaLabel(360)).toBe('~6 min left')
    expect(etaLabel(4000)).toBe('~1 h 7 min left')
  })
})
