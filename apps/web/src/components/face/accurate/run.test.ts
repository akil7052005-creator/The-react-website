import { beforeEach, describe, expect, it, vi } from 'vitest'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('../../../lib/api', () => ({ api: { get, post } }))
vi.mock('../engine', () => ({ fetchPicture: async (url: string) => url, OTHER_FACE_MAX: 0.4 }))
vi.mock('../reading', () => ({ RETRY_WAITS_MS: [0, 0], peopleBase: (id: string) => `/people/${id}`, sleep: async () => undefined, worthRetrying: () => true }))

import { facePairs } from './pairs'
import type { Pool } from './pool'
import { createAccurateRun, inParallel, lookAgain, readAndSend, readGuests } from './run'

/** A face's numbers: a direction in a plane, so two faces' likeness is the cosine of the angle between them. */
const at = (degrees: number) => Float32Array.from([Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)])
interface Seen {
  aspect?: number
  faces: { degrees: number; px?: number; box?: [number, number, number, number] }[]
}
/** A picture is just its name; `pictures` says which faces it holds; `mirror` how a face at some angle reads mirrored. */
function fakePool(pictures: Record<string, Seen>, mirror: Record<number, number> = {}, mirrored: number[] = []): Pool {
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
    embed: async (input, asMirror) => {
      if (!asMirror) return input
      const degrees = Math.round((Math.atan2(input[1], input[0]) * 180) / Math.PI)
      mirrored.push(degrees)
      return degrees in mirror ? at(mirror[degrees]) : input
    },
    pairs: async (all, size, from, to, min) => facePairs(all, size, from, to, min),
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
    const pool = fakePool({ small: { faces: [{ degrees: 0, px: 45 }] }, nobody: { faces: [{ degrees: 240 }] }, empty: { faces: [] } })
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

describe('the second, mirrored reading', () => {
  const degreesOf = (n: ArrayLike<number>) => Math.round((Math.atan2(n[1], n[0]) * 180) / Math.PI)

  it('is made only for a face near the limits, and the two readings are added', async () => {
    // 65 degrees from the registration photo is 0.42 alike: "please check" on its own. Mirrored it reads at 45 degrees,
    // and the two together (55 degrees, 0.57) are sure. 10 degrees is clearly the guest and 110 clearly not.
    const mirrored: number[] = []
    const pool = fakePool({ p: { faces: [{ degrees: 65 }] }, q: { faces: [{ degrees: 10 }, { degrees: 110 }] } }, { 65: 45 }, mirrored)
    const run = createAccurateRun([{ id: 'A', selfies: [at(0)], more: [] }])
    await readAndSend('proj', pool, run, 'p', 'p' as unknown as Blob)
    await readAndSend('proj', pool, run, 'q', 'q' as unknown as Blob)
    expect(mirrored).toEqual([65])
    expect(send('p')[0].matches).toEqual([expect.objectContaining({ guestId: 'A', doubtful: false })])
    expect(send('p')[0].matches[0].similarity).toBeCloseTo(Math.cos((55 * Math.PI) / 180), 5)
    expect(degreesOf(run.held.get('p')!.faces[0].numbers)).toBe(55)
  })

  it('is always made for a registration photo', async () => {
    const mirrored: number[] = []
    const pool = fakePool({ a: { faces: [{ degrees: 30 }] } }, { 30: 50 }, mirrored)
    const { guests } = await readGuests(pool, [{ guestId: 'A', url: 'a', url2: null }])
    expect(mirrored).toEqual([30])
    expect(degreesOf(guests[0].selfies[0])).toBe(40)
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

describe('grouping the event’s faces', () => {
  // Priya's registration photo is at 0 degrees. Three photos show her about 63 degrees away (0.45: "please check", and
  // too unlike to teach the second look), one at 100 degrees (nobody on its own), and one holds a stranger at 200.
  const pictures = { a: { faces: [{ degrees: 62.5 }] }, b: { faces: [{ degrees: 63 }] }, c: { faces: [{ degrees: 63.5 }] }, turned: { faces: [{ degrees: 100 }] }, other: { faces: [{ degrees: 200 }] } }
  const priya = () => [{ id: 'priya', selfies: [at(0)], more: [] }]
  const read = async (pool: Pool, from: Record<string, Seen> = pictures) => {
    const run = createAccurateRun(priya())
    for (const p of Object.keys(from)) await readAndSend('proj', pool, run, p, p as unknown as Blob)
    return run
  }
  const broken = (pool: Pool): Pool => ({ ...pool, pairs: async () => Promise.reject(new Error('the engine stopped')) })

  it('gives her the turned face that is one person with hers, and tells the server', async () => {
    const pool = fakePool(pictures)
    const run = await read(pool)
    expect(send('a')[0].matches).toEqual([expect.objectContaining({ guestId: 'priya', doubtful: true })])
    expect(send('turned')[0].matches).toEqual([])
    post.mockClear()
    await lookAgain('proj', run, undefined, undefined, pool)
    expect(send('turned').at(-1)!.matches).toEqual([expect.objectContaining({ guestId: 'priya', doubtful: true })])
    expect(send('other')).toEqual([])
  })

  it('keeps what the second look found when the grouping can’t be worked out', async () => {
    const pool = fakePool(pictures)
    const run = await read(pool)
    post.mockClear()
    await lookAgain('proj', run, undefined, undefined, broken(pool))
    expect(post).not.toHaveBeenCalled()
  })

  it('learns how she looks here from faces just under sure too', async () => {
    // 61 degrees is 0.48 alike: "please check", but like enough to teach.
    const nearly = { ...pictures, a: { faces: [{ degrees: 61 }] }, b: { faces: [{ degrees: 61 }] }, c: { faces: [{ degrees: 61 }] } }
    const pool = fakePool(nearly)
    const run = await read(pool, nearly)
    post.mockClear()
    await lookAgain('proj', run, undefined, undefined, broken(pool))
    expect(send('turned').at(-1)!.matches).toEqual([expect.objectContaining({ guestId: 'priya', doubtful: false })])
    expect(send('other')).toEqual([])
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
