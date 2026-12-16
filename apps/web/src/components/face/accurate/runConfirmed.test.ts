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
import { createAccurateRun, includeRead, keptReading, lookAgain, readAndSend } from './run'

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

describe('a small face', () => {
  /** A pool whose one face per picture is `px` pixels wide, turned `degrees` from the registration photo. */
  const sized = (pictures: Record<string, [degrees: number, px: number]>): Pool => ({
    size: 2,
    detect: async (picture) => {
      const [degrees, px] = pictures[picture as unknown as string]
      return { aspect: 1.5, faces: [{ box: [0.1, 0.2, 0.2, 0.3], px, score: 0.9, input: at(degrees) }] }
    },
    embed: async (input) => input,
    pairs: async (all, size, from, to, min) => facePairs(all, size, from, to, min),
    stop: () => undefined,
  })

  it('is sure from 48 pixels, and "please check" below that', async () => {
    const pool = sized({ small: [30, 52], tiny: [30, 45] })
    const run = createAccurateRun([priya()])
    await readAndSend('P', pool, run, 'small-face', 'small' as unknown as Blob)
    await readAndSend('P', pool, run, 'tiny-face', 'tiny' as unknown as Blob)
    expect(lastFor('small-face')).toEqual([['Priya', false]])
    expect(lastFor('tiny-face')).toEqual([['Priya', true]])
  })

  it('does not teach the second look, though it is sure; a face of 70 pixels does', async () => {
    // The first face is 40 degrees away (0.77, sure); the second is 75 degrees away (0.26) but 35 from the first (0.82).
    const pictures: Record<string, [number, number]> = { near: [40, 60], far: [75, 120] }
    const small = createAccurateRun([priya()])
    for (const id of ['near', 'far']) await readAndSend('P', sized(pictures), small, `small-${id}`, id as unknown as Blob)
    await lookAgain('P', small)
    expect(lastFor('small-far')).toEqual([])

    const big = createAccurateRun([priya()])
    for (const id of ['near', 'far']) await readAndSend('P', sized({ ...pictures, near: [40, 70] }), big, `big-${id}`, id as unknown as Blob)
    await lookAgain('P', big)
    expect(lastFor('big-far')).toEqual([['Priya', false]])
  })
})

describe('photos read earlier on this computer join the second look', () => {
  // The first face is 40 degrees from the registration photo (sure); the second is 75 degrees away (nobody on its own)
  // but 35 from the first.
  const pictures = { near: [40], far: [75] }

  it('so an upload learns from the photos of an earlier one', async () => {
    const pool = poolOf(pictures)
    await readAndSend('E', pool, createAccurateRun([priya()]), 'earlier', 'near' as unknown as Blob)
    await vi.waitFor(async () => expect(await keptReading('E', 'earlier', false)).not.toBeNull())

    const alone = createAccurateRun([priya()])
    await readAndSend('E', pool, alone, 'later', 'far' as unknown as Blob)
    await lookAgain('E', alone)
    expect(lastFor('later')).toEqual([])

    post.mockClear()
    const both = createAccurateRun([priya()])
    await readAndSend('E', pool, both, 'later', 'far' as unknown as Blob)
    await includeRead('E', both, ['earlier', 'later'], new Set())
    // The earlier photo is only held: the server already knows it.
    expect(sentFor('earlier')).toEqual([])
    await lookAgain('E', both)
    expect(lastFor('later')).toEqual([['Priya', false]])
  })

  it('and one the server has not compared with every guest yet is sent now', async () => {
    const pool = poolOf(pictures)
    await readAndSend('U', pool, createAccurateRun([priya()]), 'seen-by-one', 'near' as unknown as Blob)
    await vi.waitFor(async () => expect(await keptReading('U', 'seen-by-one', false)).not.toBeNull())
    post.mockClear()

    const run = createAccurateRun([priya(), { id: 'Arun', selfies: [at(130)], more: [] }])
    await includeRead('U', run, ['seen-by-one', 'never-read'], new Set(['seen-by-one', 'never-read']))
    expect(lastFor('seen-by-one')).toEqual([['Priya', false]])
    expect(sentFor('never-read')).toEqual([])
  })
})
