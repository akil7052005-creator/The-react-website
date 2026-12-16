import { facePairs } from './pairs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, post, loadAccurate, closeAccurate } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), loadAccurate: vi.fn(), closeAccurate: vi.fn() }))
vi.mock('../../../lib/api', () => ({ api: { get, post } }))
vi.mock('../engine', () => ({ fetchPicture: async (url: string) => url, OTHER_FACE_MAX: 0.4 }))
vi.mock('../reading', () => ({ RETRY_WAITS_MS: [0], peopleBase: (id: string) => `/people/${id}`, sleep: async () => undefined, worthRetrying: () => true }))
vi.mock('./pool', () => ({ loadAccurate, closeAccurate }))

import type { Pool } from './pool'
import { createAccurateUploadReader } from './uploadReader'

const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
/** A picture is just its name: "me" is the guest, "sara-40" a photo of her at 40 degrees, "sara-85" at 85, "broken" can't be opened. */
const pool: Pool = {
  size: 2,
  detect: async (picture) => {
    const name = picture as unknown as string
    if (name === 'broken') throw new Error('cannot open')
    const degrees = name === 'me' ? 0 : name === 'sara-40' ? 40 : name === 'sara-85' ? 85 : 200
    return { aspect: 1.5, faces: [{ box: [0.2, 0.2, 0.4, 0.5], px: 120, score: 0.9, input: at(degrees) }] }
  },
  embed: async (input) => input,
  pairs: async (all, size, from, to, min) => facePairs(all, size, from, to, min),
  stop: () => undefined,
}
const guest = { guestId: 'sara', url: 'me', url2: null }
const file = (name: string) => name as unknown as Blob
const sent = (photo: string) => post.mock.calls.filter((c) => (c[1] as { photoId: string }).photoId === photo)

beforeEach(() => {
  get.mockReset().mockResolvedValue({ selfies: [guest] })
  post.mockReset().mockResolvedValue({ ok: true, added: 1, maybe: 0 })
  loadAccurate.mockReset().mockResolvedValue(pool)
  closeAccurate.mockReset()
})

describe('the Accurate engine while photos upload', () => {
  it('reads each original as it arrives, looks again at the end and lets the engine go', async () => {
    const changes: number[] = []
    const reader = createAccurateUploadReader('proj', (r) => changes.push(r.read))
    reader.push(file('sara-40'), 'p1')
    reader.push(file('sara-85'), 'p2')
    reader.push(file('broken'), 'p3')
    const r = await reader.done()
    expect(get).toHaveBeenCalledWith('/people/proj?engine=accurate')
    expect(r).toMatchObject({ queued: 3, read: 2, failed: 1, engine: 'accurate', unchecked: 0 })
    // p2 (85 degrees) is only found after what p1 taught: it was sent twice, the second time with her in it.
    expect(sent('p2')).toHaveLength(2)
    expect((sent('p2')[1][1] as { matches: unknown[] }).matches).toHaveLength(1)
    expect(sent('p1')).toHaveLength(1)
    expect(r.timings?.passes).toBe(1)
    expect(closeAccurate).toHaveBeenCalledTimes(1)
    expect(changes.length).toBeGreaterThan(3)
  })

  it('says so when the engine could not start, and reads nothing', async () => {
    loadAccurate.mockReset().mockRejectedValue(new Error('no worker'))
    const reader = createAccurateUploadReader('proj', () => undefined)
    reader.push(file('sara-40'), 'p1')
    const r = await reader.done()
    expect(r).toMatchObject({ queued: 1, read: 0, failed: 1, engineFailed: true })
    expect(post).not.toHaveBeenCalled()
    expect(closeAccurate).not.toHaveBeenCalled()
  })

  it('says so when no guest has a clear registration photo', async () => {
    get.mockReset().mockResolvedValue({ selfies: [{ guestId: 'x', url: 'broken', url2: null }] })
    const reader = createAccurateUploadReader('proj', () => undefined)
    reader.push(file('sara-40'), 'p1')
    const r = await reader.done()
    expect(r).toMatchObject({ read: 0, failed: 1, engineFailed: true })
    expect(closeAccurate).toHaveBeenCalledTimes(1)
  })

  it('stops reading when asked, without waiting for the photos not yet started', async () => {
    const reader = createAccurateUploadReader('proj', () => undefined)
    for (let i = 0; i < 8; i++) reader.push(file('sara-40'), `p${i}`)
    reader.stop()
    const r = await reader.done()
    expect(r.read).toBeLessThan(8)
    expect(r.timings).toBeUndefined()
    expect(closeAccurate).toHaveBeenCalledTimes(1)
  })
})
