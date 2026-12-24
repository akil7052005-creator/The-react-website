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
import { createAccurateRun, lookAgain, readAndSend } from './run'

const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
/** Each picture's faces by how many degrees they are turned from the guest's registration photo (their box is by their place in the picture). */
function poolOf(pictures: Record<string, number[]>) {
  const pool: Pool = {
    size: 2,
    detect: async (picture) => ({ aspect: 1.5, faces: pictures[picture as unknown as string].map((d, i) => ({ box: [0.1 + i * 0.3, 0.2, 0.2, 0.3] as [number, number, number, number], px: 120, score: 0.9, input: at(d) })) }),
    embed: async (input) => input,
    pairs: async (all, size, from, to, min) => facePairs(all, size, from, to, min),
    stop: () => undefined,
  }
  return pool
}
const lastFor = (photoId: string) => {
  const sent = post.mock.calls.map((c) => c[1] as { photoId: string; matches: { guestId: string; doubtful: boolean }[] }).filter((b) => b.photoId === photoId)
  return sent.at(-1)?.matches.map((m) => [m.guestId, m.doubtful])
}

// Priya's registration photo is at 0 degrees. Her look-alike relative is 50 degrees away (0.64 alike to her: sure), and
// the studio has taken one photo of the relative from her ("Not this person"). Priya herself, 10 degrees away, is 0.98 alike.
const priya = () => ({ id: 'Priya', selfies: [at(0)], more: [] })
const relativeInA = { guestId: 'Priya', photoId: 'photo-a', box: [0.1, 0.2, 0.2, 0.3, 1.5] }
const pictures = { a: [50], b: [52], c: [10] }

beforeEach(() => {
  get.mockReset()
  post.mockReset().mockResolvedValue({ ok: true, added: 1, maybe: 0, dropped: 0 })
})

async function runWith(rejected: (typeof relativeInA)[], guests = [priya()]) {
  const pool = poolOf(pictures)
  const run = createAccurateRun(guests, [], rejected)
  for (const [id, pic] of [['photo-a', 'a'], ['photo-b', 'b'], ['photo-c', 'c']]) await readAndSend('P', pool, run, id, pic as unknown as Blob)
  await lookAgain('P', run)
  return run
}

describe('the faces the studio said "Not this person" to teach the second look', () => {
  it('without them, the relative’s other photos are given to Priya', async () => {
    await runWith([])
    expect(lastFor('photo-a')).toEqual([['Priya', false]])
    expect(lastFor('photo-b')).toEqual([['Priya', false]])
    expect(lastFor('photo-c')).toEqual([['Priya', false]])
  })

  it('with the rejected face, the relative’s other photos stay out and Priya’s own photo stays in', async () => {
    const run = await runWith([relativeInA])
    expect(lastFor('photo-b')).toEqual([])
    expect(lastFor('photo-c')).toEqual([['Priya', false]])
    // The photo the studio removed is not offered again either.
    expect(lastFor('photo-a')).toEqual([])
    expect(run.guests[0].not).toHaveLength(1)
  })

  it('finds the rejected face by its place in the photo, not another face of it', async () => {
    const pool = poolOf({ a: [170, 50], b: [52], c: [10] })
    // The stranger (170 degrees) stands left, the relative right: the box is the right one's place.
    const run = createAccurateRun([priya()], [], [{ guestId: 'Priya', photoId: 'photo-a', box: [0.4, 0.2, 0.2, 0.3, 1.5] }])
    for (const [id, pic] of [['photo-a', 'a'], ['photo-b', 'b'], ['photo-c', 'c']]) await readAndSend('P', pool, run, id, pic as unknown as Blob)
    await lookAgain('P', run)
    expect(lastFor('photo-b')).toEqual([])
    expect(lastFor('photo-c')).toEqual([['Priya', false]])
  })

  it('it only matters to the guest it was rejected for', async () => {
    // The same face is the other guest's: the studio rejected it for Priya only.
    const cousin = { id: 'Cousin', selfies: [at(55)], more: [] }
    await runWith([relativeInA], [priya(), cousin] as never)
    expect(lastFor('photo-b')).toEqual([['Cousin', false]])
  })

  it('a rejected photo that was never read here, or a guest that is not in the run, is simply left out', async () => {
    const run = await runWith([{ guestId: 'Priya', photoId: 'never-read', box: [0.1, 0.2, 0.2, 0.3, 1.5] }, { guestId: 'Nobody', photoId: 'photo-a', box: [0.1, 0.2, 0.2, 0.3, 1.5] }])
    expect(lastFor('photo-b')).toEqual([['Priya', false]])
    expect(run.guests[0].not ?? []).toHaveLength(0)
  })
})
