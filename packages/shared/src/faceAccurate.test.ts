import { describe, expect, it } from 'vitest'
import { allocateAura, FACE_AURA_LEARN, FACE_AURA_MORE_PENALTY, faceAccurateSchema, pickExamples } from './faceAccurate'

/** A unit-length vector pointing `degrees` away from the first axis: its similarity to [1, 0] is cos(degrees). */
const turn = (degrees: number) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
/** Who each face is, without how alike it was. */
const who = (...args: Parameters<typeof allocateAura>) => allocateAura(...args).map(({ own: _own, sim: _sim, ...rest }) => rest)

describe('the Accurate engine: which guest a face is', () => {
  const priya = { id: 'priya', selfies: [[1, 0]] }
  const arun = { id: 'arun', selfies: [[0, 1]] }

  it('sure when alike, "please check" when only nearly, nobody when not', () => {
    expect(who([{ numbers: turn(30) }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: false }]) // 0.87 against 0.5
    expect(who([{ numbers: turn(70) }], [priya, { id: 'far', selfies: [turn(170)] }])).toEqual([{ face: 0, guest: 'priya', doubtful: true }]) // 0.34
    expect(who([{ numbers: turn(75) }], [priya, { id: 'far', selfies: [turn(175)] }])).toEqual([]) // 0.26
    expect(who([{ numbers: turn(0) }], [])).toEqual([])
  })

  it('"please check" when another guest is nearly as alike, or the face is tiny or blurry', () => {
    const twin = { id: 'twin', selfies: [turn(30)] }
    expect(who([{ numbers: turn(10) }], [priya, twin])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ numbers: turn(0) }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([{ numbers: turn(0), low: true }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
  })

  it('compares with each of a guest’s photos separately', () => {
    const two = { id: 'priya', selfies: [[1, 0], [0, 1]] }
    expect(who([{ numbers: turn(88) }], [two])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
  })

  it('a guest is in a photo once: the more alike face gets them', () => {
    expect(who([{ numbers: turn(30) }, { numbers: turn(5) }], [priya])).toEqual([{ face: 1, guest: 'priya', doubtful: false }])
  })

  it('a face goes to one guest only', () => {
    const near = { id: 'near', selfies: [turn(40)] }
    const out = who([{ numbers: turn(0) }, { numbers: turn(2) }], [priya, near])
    expect(out).toEqual([
      { face: 0, guest: 'priya', doubtful: false },
      { face: 1, guest: 'near', doubtful: true },
    ])
  })

  it('reports how alike the face is to the registration photo, apart from the found faces', () => {
    const guest = { id: 'priya', selfies: [[1, 0]], more: [turn(80)] }
    const [a] = allocateAura([{ numbers: turn(80) }], [guest])
    // 0.17 to the registration photo; the found face is a perfect match, less the penalty.
    expect(a.own).toBeCloseTo(Math.cos((80 * Math.PI) / 180), 5)
    expect(a.sim).toBeCloseTo(1 - FACE_AURA_MORE_PENALTY, 5)
    expect(a.doubtful).toBe(false)
  })

  it('a face far from the registration photo is not matched without a found face', () => {
    expect(who([{ numbers: turn(80) }], [{ id: 'priya', selfies: [[1, 0]] }])).toEqual([])
  })
})

describe('which found faces teach the engine', () => {
  const found = (own: number) => ({ own })

  it('only faces alike enough to the registration photo, the most alike first', () => {
    expect(pickExamples([found(0.2), found(0.5), found(0.9), found(FACE_AURA_LEARN)]).map((f) => f.own)).toEqual([0.9, 0.5, FACE_AURA_LEARN])
  })

  it('at most the limit, spread from the most to the least alike', () => {
    const many = Array.from({ length: 100 }, (_, i) => found(1 - i * 0.005))
    const picked = pickExamples(many, 5).map((f) => f.own)
    expect(picked).toHaveLength(5)
    expect(picked[0]).toBeCloseTo(1, 5)
    expect(picked.at(-1)).toBeGreaterThanOrEqual(FACE_AURA_LEARN)
    expect([...picked].sort((a, b) => b - a)).toEqual(picked)
  })
})

describe('the Accurate engine request', () => {
  const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const ok = { photoId: id, aspect: 1.5, guests: [id], faces: 2, matches: [{ guestId: id, box: [0.1, 0.1, 0.2, 0.3], similarity: 0.5, doubtful: false }] }

  it('accepts a photo with and without matches', () => {
    expect(faceAccurateSchema.safeParse(ok).success).toBe(true)
    expect(faceAccurateSchema.safeParse({ ...ok, matches: [] }).success).toBe(true)
  })

  it('refuses nonsense', () => {
    expect(faceAccurateSchema.safeParse({ ...ok, guests: [] }).success).toBe(false)
    expect(faceAccurateSchema.safeParse({ ...ok, aspect: 0 }).success).toBe(false)
    expect(faceAccurateSchema.safeParse({ ...ok, matches: [{ ...ok.matches[0], similarity: 2 }] }).success).toBe(false)
    expect(faceAccurateSchema.safeParse({ ...ok, matches: [{ ...ok.matches[0], box: [0, 0, 1] }] }).success).toBe(false)
    expect(faceAccurateSchema.safeParse({ ...ok, matches: Array(101).fill(ok.matches[0]) }).success).toBe(false)
  })
})
