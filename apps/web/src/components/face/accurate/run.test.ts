import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../../lib/api', () => ({ api: { get, post } }))
vi.mock('../engine', () => ({ fetchPicture: async (url: string) => url, OTHER_FACE_MAX: 0.4 }))
vi.mock('../reading', () => ({ RETRY_WAITS_MS: [0, 0], peopleBase: (id: string) => `/people/${id}`, sleep: async () => undefined, worthRetrying: () => true }))

import type { Pool } from './pool'
import { createAccurateRun, inParallel, lookAgain, readAndSend, readGuests } from './run'

/** A face's numbers: a direction in a plane, so two faces' likeness is the cosine of the angle between them. */
const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
interface Seen {
  aspect?: number
  faces: { degrees: number; px?: number; box?: [number, number, number, number] }[]
}
/** A picture is just its name; `pictures` says which faces it holds. */
function fakePool(pictures: Record<string, Seen>): Pool {
  return {
    size: 2,
    detect: async (picture) => {
      const p = pictures[picture as unknown as string]
      if (!p) throw new Error('not a picture')
      return {
        aspect: p.aspect ?? 1.5,
        faces: p.faces.map((f, i) => ({ box: f.box ?? [0.1 + i * 0.3, 0.2, 0.2, 0.3], px: f.px ?? 120, score: 0.9, input: at(f.degrees) })),
      }
    },
    embed: async (input) => input,
    stop: () => undefined,
  }
}
const send = (photo: string) => post.mock.calls.filter((c) => (c[1] as { photoId: string }).photoId === photo).map((c) => c[1] as { guests: string[]; faces: number; matches: { guestId: string; doubtful: boolean; box: number[]; similarity: number }[] })
const ok = { ok: true, added: 1, maybe: 0 }

beforeEach(() => {
  get.mockReset()
  post.mockReset().mockResolvedValue(ok)
})

describe('reading the guests’ registration photos', () => {
  it('takes the one clear face of each photo and skips a guest with none', async () => {
    const pool = fakePool({
      a1: { faces: [{ degrees: 0, box: [0.2, 0.2, 0.5, 0.6] }] },
      a2: { faces: [{ degrees: 10, box: [0.2, 0.2, 0.5, 0.6] }] },
      // Two faces of the same size: not clear whose photo it is.
      b1: { faces: [{ degrees: 90, box: [0.1, 0.2, 0.3, 0.4] }, { degrees: 100, box: [0.6, 0.2, 0.3, 0.4] }] },
      // A big face and a small one far behind: the big one is the guest.
      c1: { faces: [{ degrees: 200, box: [0.2, 0.2, 0.5, 0.6] }, { degrees: 20, box: [0.8, 0.8, 0.1, 0.1] }] },
      d1: { faces: [] },
    })
    const progress: number[] = []
    const r = await readGuests(
      pool,
      [
        { guestId: 'A', url: 'a1', url2: 'a2' },
        { guestId: 'B', url: 'b1', url2: null },
        { guestId: 'C', url: 'c1', url2: null },
        { guestId: 'D', url: 'd1', url2: null },
        { guestId: 'E', url: 'missing', url2: null },
      ],
      (done) => progress.push(done),
    )
    expect(r.guests.map((g) => [g.id, g.selfies.length]).sort()).toEqual([['A', 2], ['C', 1]])
    expect(r.failed).toBe(3)
    expect(progress.at(-1)).toBe(5)
  })
})

describe('reading a photo', () => {
  const guests = () => [
    { id: 'A', selfies: [at(0)], more: [] },
    { id: 'B', selfies: [at(120)], more: [] },
  ]

  it('sends only the faces that are a guest’s, with how many faces it held', async () => {
    const pool = fakePool({ p1: { faces: [{ degrees: 5 }, { degrees: 125 }, { degrees: 240 }] } })
    const run = createAccurateRun(guests())
    await readAndSend('proj', pool, run, 'p1', 'p1' as unknown as Blob)
    const [body] = send('p1')
    expect(body.guests).toEqual(['A', 'B'])
    expect(body.faces).toBe(3)
    expect(body.matches.map((m) => [m.guestId, m.doubtful]).sort()).toEqual([['A', false], ['B', false]])
    // Nothing about the stranger is sent: only the two matched faces' places.
    expect(body.matches).toHaveLength(2)
    expect(post.mock.calls[0][0]).toBe('/people/proj/accurate')
    // The count is what the server says it added (one request).
    expect(run).toMatchObject({ added: 1, kept: 3 })
  })

  it('calls a small face "please check" however alike it is, and a photo of nobody is still reported', async () => {
    const pool = fakePool({ small: { faces: [{ degrees: 0, px: 55 }] }, nobody: { faces: [{ degrees: 240 }] }, empty: { faces: [] } })
    const run = createAccurateRun(guests())
    await readAndSend('proj', pool, run, 'small', 'small' as unknown as Blob)
    await readAndSend('proj', pool, run, 'nobody', 'nobody' as unknown as Blob)
    await readAndSend('proj', pool, run, 'empty', 'empty' as unknown as Blob)
    expect(send('small')[0].matches).toEqual([expect.objectContaining({ guestId: 'A', doubtful: true })])
    expect(send('nobody')[0]).toMatchObject({ faces: 1, matches: [] })
    expect(send('empty')[0]).toMatchObject({ faces: 0, matches: [] })
    // Only photos with faces are held for the second look.
    expect([...run.held.keys()].sort()).toEqual(['nobody', 'small'])
  })

  it('tries the server again when it is busy, then gives up', async () => {
    const pool = fakePool({ p1: { faces: [{ degrees: 0 }] } })
    post.mockReset().mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce(ok)
    await readAndSend('proj', pool, createAccurateRun(guests()), 'p1', 'p1' as unknown as Blob)
    expect(post).toHaveBeenCalledTimes(2)
    post.mockReset().mockRejectedValue({ status: 503 })
    await expect(readAndSend('proj', pool, createAccurateRun(guests()), 'p1', 'p1' as unknown as Blob)).rejects.toMatchObject({ status: 503 })
    expect(post).toHaveBeenCalledTimes(3)
  })
})

describe('the second look', () => {
  // Priya's registration photo is at 0 degrees. Photo one shows her at 40 degrees (clearly her), photo two at 85 degrees:
  // too unlike her registration photo (cosine 0.09) to be found at first, but 45 degrees from how she looks in photo one.
  const priya = () => [{ id: 'priya', selfies: [at(0)], more: [] }]
  const pictures = { one: { faces: [{ degrees: 40 }] }, two: { faces: [{ degrees: 85 }] }, far: { faces: [{ degrees: 170 }] } }

  it('finds a photo that the registration photo alone missed, and tells the server only about it', async () => {
    const pool = fakePool(pictures)
    const run = createAccurateRun(priya())
    for (const p of ['one', 'two', 'far']) await readAndSend('proj', pool, run, p, p as unknown as Blob)
    expect(send('two')[0].matches).toEqual([])
    post.mockClear()
    const shown: [number, number][] = []
    await lookAgain('proj', run, (done, total) => shown.push([done, total]))
    expect(post).toHaveBeenCalledTimes(1)
    expect(send('two')[0].matches).toEqual([expect.objectContaining({ guestId: 'priya', doubtful: false })])
    expect(shown).toEqual([[0, 1]])
    expect(run.looks).toBe(1)
  })

  it('does not let a found photo teach, so a guess never feeds the next guess', async () => {
    const pool = fakePool({ ...pictures, third: { faces: [{ degrees: 130 }] } })
    const run = createAccurateRun(priya())
    for (const p of ['one', 'two', 'third']) await readAndSend('proj', pool, run, p, p as unknown as Blob)
    post.mockClear()
    await lookAgain('proj', run)
    // 130 degrees is 45 degrees from photo two (found through photo one) but 90 from photo one: still not found.
    expect(send('third')).toEqual([])
    expect(run.guests[0].more).toHaveLength(1)
  })

  it('does nothing when nobody was found to learn from', async () => {
    const pool = fakePool({ far: { faces: [{ degrees: 170 }] } })
    const run = createAccurateRun(priya())
    await readAndSend('proj', pool, run, 'far', 'far' as unknown as Blob)
    post.mockClear()
    await lookAgain('proj', run)
    expect(post).not.toHaveBeenCalled()
    expect(run.looks).toBe(0)
  })

  it('tries a photo again when it could not be told the first time, and lists it if it never works', async () => {
    const pool = fakePool(pictures)
    const run = createAccurateRun(priya())
    for (const p of ['one', 'two']) await readAndSend('proj', pool, run, p, p as unknown as Blob)
    post.mockReset().mockRejectedValue({ status: 500 })
    await lookAgain('proj', run)
    expect([...run.missed]).toEqual(['two'])
    // The server is back: the next look sends it.
    post.mockReset().mockResolvedValue(ok)
    await lookAgain('proj', run)
    expect(run.missed.size).toBe(0)
    expect(send('two')).toHaveLength(1)
  })

  it('stops when asked', async () => {
    const pool = fakePool(pictures)
    const run = createAccurateRun(priya())
    for (const p of ['one', 'two']) await readAndSend('proj', pool, run, p, p as unknown as Blob)
    post.mockClear()
    await lookAgain('proj', run, undefined, () => true)
    expect(post).not.toHaveBeenCalled()
  })
})

describe('doing several things at once', () => {
  it('keeps to the limit and stops taking new items once told to', async () => {
    let running = 0
    let most = 0
    const done: number[] = []
    let stop = false
    await inParallel(
      [1, 2, 3, 4, 5, 6],
      2,
      async (n) => {
        running++
        most = Math.max(most, running)
        await new Promise((r) => setTimeout(r, 1))
        running--
        done.push(n)
        if (n === 3) stop = true
      },
      () => stop,
    )
    expect(most).toBe(2)
    expect(done.length).toBeLessThan(6)
    expect(done).toContain(3)
  })
})
