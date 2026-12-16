import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../../lib/api', () => ({ api: { get, post } }))
vi.mock('../engine', () => ({ fetchPicture: async (url: string) => url, OTHER_FACE_MAX: 0.4 }))
vi.mock('../reading', () => ({ RETRY_WAITS_MS: [0, 0], peopleBase: (id: string) => `/people/${id}`, sleep: async () => undefined, worthRetrying: () => true }))
// A cache that really keeps things (the test browser has no IndexedDB).
vi.mock('./faceCache', async (original) => {
  const m = await original<typeof import('./faceCache')>()
  return { ...m, faceCache: m.createFaceCache(m.memoryStore(), 'test') }
})

import { facePairs } from './pairs'
import type { Pool } from './pool'
import { createAccurateRun, keptReading, matchKept, readAndSend, readGuests } from './run'

const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
function countingPool(pictures: Record<string, number[]>) {
  const calls = { detect: 0, embed: 0 }
  const pool: Pool = {
    size: 2,
    detect: async (picture) => {
      calls.detect++
      return { aspect: 1.5, faces: pictures[picture as unknown as string].map((d, i) => ({ box: [0.1 + i * 0.3, 0.2, 0.2, 0.3] as [number, number, number, number], px: 120, score: 0.9, input: at(d) })) }
    },
    embed: async (input) => {
      calls.embed++
      return input
    },
    pairs: async (all, size, from, to, min) => facePairs(all, size, from, to, min),
    stop: () => undefined,
  }
  return { pool, calls }
}

beforeEach(() => {
  get.mockReset()
  post.mockReset().mockResolvedValue({ ok: true, added: 1, maybe: 0, dropped: 0 })
})

describe('a photo that was read before is not read again', () => {
  it('compares the kept faces with the guests and tells the server the same thing', async () => {
    const { pool, calls } = countingPool({ pic: [0, 90] })
    const guest = { id: 'Priya', selfies: [at(5)], more: [] }
    const first = createAccurateRun([guest])
    await readAndSend('P', pool, first, 'photo-1', 'pic' as unknown as Blob)
    expect(calls).toEqual({ detect: 1, embed: 2 })
    await vi.waitFor(async () => expect(await keptReading('P', 'photo-1', false)).not.toBeNull())

    // A later run (Look again, or a guest who registered afterwards) goes straight to comparing.
    const kept = (await keptReading('P', 'photo-1', false))!
    const second = createAccurateRun([guest, { id: 'Arun', selfies: [at(88)], more: [] }])
    await matchKept('P', second, 'photo-1', kept)
    expect(calls).toEqual({ detect: 1, embed: 2 })
    const sent = post.mock.calls.map((c) => c[1] as { guests: string[]; matches: { guestId: string; doubtful: boolean }[] })
    expect(sent[0].matches.map((m) => [m.guestId, m.doubtful])).toEqual([['Priya', false]])
    expect(sent[1].guests).toEqual(['Priya', 'Arun'])
    expect(sent[1].matches.map((m) => [m.guestId, m.doubtful]).sort()).toEqual([['Arun', false], ['Priya', false]])
    // The faces are kept for the second look as after a reading.
    expect(second.held.get('photo-1')?.faces).toHaveLength(2)
  })

  it('a reading of the stored copy is read again from the originals, but a reading of an original is used for both', async () => {
    const { pool } = countingPool({ pic: [0] })
    const run = createAccurateRun([{ id: 'A', selfies: [at(0)], more: [] }])
    await readAndSend('P', pool, run, 'copy', 'pic' as unknown as Blob, false)
    await readAndSend('P', pool, run, 'orig', 'pic' as unknown as Blob, true)
    await vi.waitFor(async () => expect(await keptReading('P', 'orig', false)).not.toBeNull())
    expect(await keptReading('P', 'copy', false)).not.toBeNull()
    expect(await keptReading('P', 'copy', true)).toBeNull()
    expect(await keptReading('P', 'orig', true)).not.toBeNull()
  })

  it('a photo the server failed on is kept anyway, so it is not read again to be retried', async () => {
    post.mockRejectedValue(new Error('offline'))
    const { pool } = countingPool({ pic: [0] })
    const run = createAccurateRun([{ id: 'A', selfies: [at(0)], more: [] }])
    await expect(readAndSend('P', pool, run, 'late', 'pic' as unknown as Blob)).rejects.toThrow('offline')
    await vi.waitFor(async () => expect(await keptReading('P', 'late', false)).not.toBeNull())
  })
})

describe('a registration photo that was read before is not read again', () => {
  it('uses the kept numbers by key, and reads a new photo (a new key) afresh', async () => {
    const { pool, calls } = countingPool({ a1: [0], a1new: [40] })
    const selfie = (url: string, key: string) => ({ guestId: 'A', url, url2: null, key, key2: null })
    const first = await readGuests(pool, [selfie('a1', 'k1')])
    expect(first.guests[0].selfies[0]).toEqual(at(0))
    expect(calls.detect).toBe(1)
    await vi.waitFor(async () => {
      const again = await readGuests(pool, [selfie('a1', 'k1')])
      expect(again.guests).toHaveLength(1)
    })
    const detectsBefore = calls.detect
    const same = await readGuests(pool, [selfie('a1', 'k1')])
    expect(same.guests[0].selfies[0]).toEqual(at(0))
    expect(calls.detect).toBe(detectsBefore)
    // The guest took a new photo: another key, read afresh.
    const fresh = await readGuests(pool, [selfie('a1new', 'k2')])
    expect(fresh.guests[0].selfies[0]).toEqual(at(40))
    expect(calls.detect).toBe(detectsBefore + 1)
  })
})
