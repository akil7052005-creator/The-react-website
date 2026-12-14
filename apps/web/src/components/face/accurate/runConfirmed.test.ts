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

import type { Pool } from './pool'
import { createAccurateRun, keptReading, lookAgain, readAndSend } from './run'

const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
/** Each picture's faces by how many degrees they are turned from the guest's registration photo (their box is by their place in the picture). */
function poolOf(pictures: Record<string, number[]>) {
  const pool: Pool = {
    size: 2,
    detect: async (picture) => ({ aspect: 1.5, faces: pictures[picture as unknown as string].map((d, i) => ({ box: [0.1 + i * 0.3, 0.2, 0.2, 0.3] as [number, number, number, number], px: 120, score: 0.9, input: at(d) })) }),
    embed: async (input) => input,
    stop: () => undefined,
  }
  return pool
}
const sentFor = (photoId: string) => post.mock.calls.map((c) => c[1] as { photoId: string; matches: { guestId: string; doubtful: boolean }[] }).filter((b) => b.photoId === photoId)
const lastFor = (photoId: string) => sentFor(photoId).at(-1)?.matches.map((m) => [m.guestId, m.doubtful])

// Priya's registration photo is at 0 degrees. A face 62 degrees away scores 0.47: only "please check". One 70 degrees
// away scores 0.34: nobody. Yet the two are 8 degrees apart, the same person looking the way she does at this event.
const priya = () => ({ id: 'Priya', selfies: [at(0)], more: [] })

beforeEach(() => {
  get.mockReset()
  post.mockReset().mockResolvedValue({ ok: true, added: 1, maybe: 0, dropped: 0 })
})

describe('the faces the studio said "Yes" to teach the second look', () => {
  it('without them, a guest whose registration photo looks little like her is not found where she looks like herself at the event', async () => {
    const pool = poolOf({ a: [62], b: [70] })
    const run = createAccurateRun([priya()])
    await readAndSend('P', pool, run, 'photo-a', 'a' as unknown as Blob)
    await readAndSend('P', pool, run, 'photo-b', 'b' as unknown as Blob)
    await lookAgain('P', run)
    expect(lastFor('photo-a')).toEqual([['Priya', true]])
    expect(lastFor('photo-b')).toEqual([])
  })

  it('with the face the studio confirmed, the same look-alike photo is found', async () => {
    const pool = poolOf({ a: [62], b: [70] })
    const run = createAccurateRun([priya()], [{ guestId: 'Priya', photoId: 'photo-a', box: [0.1, 0.2, 0.2, 0.3, 1.5] }])
    await readAndSend('P', pool, run, 'photo-a', 'a' as unknown as Blob)
    await readAndSend('P', pool, run, 'photo-b', 'b' as unknown as Blob)
    await lookAgain('P', run)
    expect(lastFor('photo-b')).toEqual([['Priya', false]])
    // The confirmed photo itself is now sure too, but the server leaves what the studio decided as it is.
    expect(lastFor('photo-a')).toEqual([['Priya', false]])
  })

  it('learns from the face at the confirmed place, not another face in the photo', async () => {
    // Photo a holds a stranger (170 degrees) to the left and Priya (62 degrees) to the right.
    const pool = poolOf({ a: [170, 62], b: [70], c: [172] })
    const taught = (box: number[]) => [{ guestId: 'Priya', photoId: 'photo-a', box }]
    const right = createAccurateRun([priya()], taught([0.4, 0.2, 0.2, 0.3, 1.5]))
    for (const [id, pic] of [['photo-a', 'a'], ['photo-b', 'b'], ['photo-c', 'c']]) await readAndSend('P', pool, right, id, pic as unknown as Blob)
    await lookAgain('P', right)
    expect(lastFor('photo-b')).toEqual([['Priya', false]])
    expect(lastFor('photo-c')).toEqual([])

    // Had the stranger's place been taken for hers, her look-alike photo would be found and Priya's missed: the place matters.
    post.mockClear()
    const wrong = createAccurateRun([priya()], taught([0.1, 0.2, 0.2, 0.3, 1.5]))
    for (const [id, pic] of [['photo-a', 'a'], ['photo-b', 'b'], ['photo-c', 'c']]) await readAndSend('P', pool, wrong, id, pic as unknown as Blob)
    await lookAgain('P', wrong)
    expect(lastFor('photo-b')).toEqual([])
    expect(lastFor('photo-c')).toEqual([['Priya', false]])
  })

  it('a confirmed photo read earlier on this computer teaches too, though this run does not read it', async () => {
    const pool = poolOf({ a: [62], b: [70] })
    await readAndSend('P', pool, createAccurateRun([priya()]), 'photo-a', 'a' as unknown as Blob)
    await vi.waitFor(async () => expect(await keptReading('P', 'photo-a', false)).not.toBeNull())
    post.mockClear()

    const run = createAccurateRun([priya()], [{ guestId: 'Priya', photoId: 'photo-a', box: [0.1, 0.2, 0.2, 0.3, 1.5] }])
    await readAndSend('P', pool, run, 'photo-b', 'b' as unknown as Blob)
    expect(lastFor('photo-b')).toEqual([])
    await lookAgain('P', run)
    expect(lastFor('photo-b')).toEqual([['Priya', false]])
  })

  it('a confirmed photo that was never read here is simply left out', async () => {
    const pool = poolOf({ b: [70] })
    const run = createAccurateRun([priya()], [{ guestId: 'Priya', photoId: 'never-read', box: [0.1, 0.2, 0.2, 0.3, 1.5] }, { guestId: 'Nobody', photoId: 'photo-b', box: [0.1, 0.2, 0.2, 0.3, 1.5] }])
    await readAndSend('P', pool, run, 'photo-b', 'b' as unknown as Blob)
    await lookAgain('P', run)
    expect(lastFor('photo-b')).toEqual([])
  })
})
