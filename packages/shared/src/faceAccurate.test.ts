import { describe, expect, it } from 'vitest'
import { allocateAura, FACE_AURA_CHECK, FACE_AURA_LEARN, FACE_AURA_NOT, FACE_AURA_NOT_MARGIN, FACE_AURA_SURE, faceAccurateSchema, faceMoreTax, faceReference, faceSimilarity, pickExamples, refusedFor } from './faceAccurate'

/** A unit-length vector pointing `degrees` away from the first axis: its similarity to [1, 0] is cos(degrees). */
const turn = (degrees: number) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
/** Who each face is, without how alike it was. */
const who = (...args: Parameters<typeof allocateAura>) => allocateAura(...args).map(({ own: _own, sim: _sim, tie: _tie, ...rest }) => rest)

describe('the Accurate engine: which guest a face is', () => {
  const priya = { id: 'priya', selfies: [[1, 0]] }
  const arun = { id: 'arun', selfies: [[0, 1]] }

  it('sure when alike, "please check" when only nearly, nobody when not', () => {
    expect(who([{ numbers: turn(30) }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: false }]) // 0.87 against 0.5
    expect(who([{ numbers: turn(63) }], [priya, { id: 'far', selfies: [turn(170)] }])).toEqual([{ face: 0, guest: 'priya', doubtful: true }]) // 0.45
    expect(who([{ numbers: turn(70) }], [priya, { id: 'far', selfies: [turn(175)] }])).toEqual([]) // 0.34
    expect(who([{ numbers: turn(0) }], [])).toEqual([])
  })

  it('the limits sit where the measured stranger rates put them', () => {
    // The old limits (0.36 and 0.30) let in about 1 % of strangers among Indian women: do not loosen them without new measurements.
    // Faces near the limits are read mirrored too, which lifts strangers: 0.50 and 0.42 let in as many as 0.48 and 0.40 did before.
    // With SFace joined to AuraFace, 0.43 lets in no more than 0.42 did with AuraFace alone.
    expect(FACE_AURA_SURE).toBeGreaterThanOrEqual(0.5)
    expect(FACE_AURA_CHECK).toBeGreaterThanOrEqual(0.43)
    expect(FACE_AURA_CHECK).toBeLessThan(FACE_AURA_SURE)
    const at = (similarity: number) => [Math.sqrt(1 - similarity ** 2), similarity] // alike to [0, 1] by exactly this much
    const guest = { id: 'priya', selfies: [[0, 1]] }
    expect(who([{ numbers: at(FACE_AURA_SURE + 0.005) }], [guest])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([{ numbers: at(FACE_AURA_SURE - 0.005) }], [guest])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ numbers: at(FACE_AURA_CHECK + 0.005) }], [guest])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ numbers: at(FACE_AURA_CHECK - 0.005) }], [guest])).toEqual([])
  })

  it('"please check" when another guest is nearly as alike, or the face is tiny or blurry', () => {
    const twin = { id: 'twin', selfies: [turn(30)] }
    expect(who([{ numbers: turn(10) }], [priya, twin])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ numbers: turn(0) }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([{ numbers: turn(0), low: true }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    // Only the near tie is marked as one: such a face teaches the second look nothing.
    expect(allocateAura([{ numbers: turn(10) }], [priya, twin])[0].tie).toBe(true)
    expect(allocateAura([{ numbers: turn(0), low: true }], [priya])[0].tie).toBeUndefined()
  })

  it('compares with the average of a guest’s two photos, which is like the faces between them', () => {
    const two = { id: 'priya', selfies: [turn(-30), turn(30)] }
    // Straight ahead: half way between the two photos.
    expect(who([{ numbers: turn(0) }], [two])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    // The average beats either photo (0.87 each).
    expect(allocateAura([{ numbers: turn(0) }], [two])[0].own).toBeGreaterThan(Math.cos((30 * Math.PI) / 180) + 0.04)
    // It keeps three quarters of the lift a plain average scaled to length 1 would give.
    const c = Math.cos((60 * Math.PI) / 180)
    expect(faceSimilarity(turn(0), faceReference(two.selfies))).toBeCloseTo(Math.cos((30 * Math.PI) / 180) / Math.sqrt((1 + c) / 2) ** 0.75, 5)
  })

  it('counts two nearly identical photos much as one', () => {
    const one = faceSimilarity(turn(40), faceReference([turn(0)]))
    const two = faceSimilarity(turn(40), faceReference([turn(0), turn(4)]))
    expect(Math.abs(two - one)).toBeLessThan(0.05)
    expect(two).toBeGreaterThan(one)
  })

  it('leaves out a second photo that does not look like the same person', () => {
    const mixed = { id: 'priya', selfies: [[1, 0], [0, 1]] }
    expect(faceReference(mixed.selfies)).toEqual([1, 0])
    expect(who([{ numbers: turn(88) }], [mixed])).toEqual([])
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

  it('also compares with the registration photo and the found faces added into one', () => {
    // The registration photo at 0 degrees and a found face at 50: a face at 25 is 0.91 alike to each, but a perfect
    // match for the two added together.
    const guest = { id: 'priya', selfies: [[1, 0]], more: [turn(50)] }
    const [a] = allocateAura([{ numbers: turn(25) }], [guest])
    expect(a.sim).toBeCloseTo(1, 5)
    // A new set of found faces makes a new one.
    guest.more = [turn(40)]
    expect(allocateAura([{ numbers: turn(20) }], [guest])[0].sim).toBeCloseTo(1, 5)
    // A face the studio confirmed that looks quite unlike the registration photo is compared on its own, not added in.
    guest.more = [turn(120)]
    expect(allocateAura([{ numbers: turn(60) }], [guest])[0].sim).toBeCloseTo(Math.cos(Math.PI / 3), 5)
  })

  it('reports how alike the face is to the registration photo, apart from the found faces', () => {
    const guest = { id: 'priya', selfies: [[1, 0]], more: [turn(80)] }
    const [a] = allocateAura([{ numbers: turn(80) }], [guest])
    // 0.17 to the registration photo; the found face is a perfect match, less the tax for one found face.
    expect(a.own).toBeCloseTo(Math.cos((80 * Math.PI) / 180), 5)
    expect(a.sim).toBeCloseTo(1 - faceMoreTax(1), 5)
    expect(a.doubtful).toBe(false)
  })

  it('the more found faces a face is compared with, the more alike it must be to count', () => {
    expect(faceMoreTax(16)).toBeGreaterThan(faceMoreTax(4))
    expect(faceMoreTax(4)).toBeGreaterThan(faceMoreTax(1))
    // A face that is 0.51 alike to the nearest of 16 found faces is not sure, but is alike enough to one of 1 found face.
    const at = (similarity: number) => [similarity, Math.sqrt(1 - similarity ** 2)]
    const far = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? [1, 0] : [-1, 0]))
    const few = { id: 'priya', selfies: [[-1, 0]], more: far(1) }
    const many = { id: 'priya', selfies: [[-1, 0]], more: far(16) }
    expect(who([{ numbers: at(0.51) }], [few])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([{ numbers: at(0.51) }], [many])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    // Many photos of one guest ask only a little more than one: they all look like the same person.
    expect(faceMoreTax(16) - faceMoreTax(1)).toBeLessThan(0.03)
  })

  it('a face far from the registration photo is not matched without a found face', () => {
    expect(who([{ numbers: turn(80) }], [{ id: 'priya', selfies: [[1, 0]] }])).toEqual([])
  })
})

describe('"Not this person" teaches the engine whom a guest is not', () => {
  const priya = { id: 'priya', selfies: [turn(0)] }
  /** A relative: 50 degrees from Priya (0.64 alike to her) and the face the studio took from her. */
  const sheIsNot = [turn(50)]

  it('refuses a face that looks like the rejected one more than like the guest, and nobody else', () => {
    const withNot = { ...priya, not: sheIsNot }
    // The relative's other photos: nearly the rejected face (0.99) and only 0.62 like Priya.
    expect(refusedFor({ numbers: turn(52) }, withNot)).toBe(true)
    // Priya herself, turned a little: 0.77 like the rejected face but 0.98 like her own photo, so not refused.
    expect(refusedFor({ numbers: turn(10) }, withNot)).toBe(false)
    // A face unlike the rejected one.
    expect(refusedFor({ numbers: turn(-50) }, withNot)).toBe(false)
    // Nothing rejected, nothing refused.
    expect(refusedFor({ numbers: turn(52) }, priya)).toBe(false)
    expect(refusedFor({ numbers: turn(52) }, { ...priya, not: [] })).toBe(false)
  })

  it('needs the face to be alike to the rejected one by the limit, and to prefer it by the margin', () => {
    // A face with these two likenesses (the rejected and the registration vectors are perpendicular).
    const like = (toRejected: number, toGuest: number) => ({ numbers: [toRejected, toGuest, Math.sqrt(Math.max(0, 1 - toRejected ** 2 - toGuest ** 2))] })
    const g = { id: 'priya', selfies: [[0, 1, 0]], not: [[1, 0, 0]] }
    expect(refusedFor(like(FACE_AURA_NOT + 0.01, 0.3), g)).toBe(true)
    expect(refusedFor(like(FACE_AURA_NOT - 0.01, 0.3), g)).toBe(false)
    // Alike to the rejected face by 0.7: refused when the guest's photo is at least the margin less alike, not when it is nearly as alike.
    expect(refusedFor(like(0.7, 0.7 - FACE_AURA_NOT_MARGIN - 0.01), g)).toBe(true)
    expect(refusedFor(like(0.7, 0.7 - FACE_AURA_NOT_MARGIN + 0.05), g)).toBe(false)
  })

  it('a refused face is not given to the guest, sure or "please check"; others get the same answers as before', () => {
    const face = { numbers: turn(52) } // 0.62 like Priya: sure without the rejection
    expect(who([face], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([face], [{ ...priya, not: sheIsNot }])).toEqual([])
    // It can still be another guest's.
    const cousin = { id: 'cousin', selfies: [turn(55)] }
    expect(who([face], [{ ...priya, not: sheIsNot }, cousin])).toEqual([{ face: 0, guest: 'cousin', doubtful: false }])
    // Priya's own face is still hers.
    expect(who([{ numbers: turn(5) }], [{ ...priya, not: sheIsNot }])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
  })

  it('keeps out a face the found faces would have let in', () => {
    const learned = { ...priya, more: [turn(40)], not: [turn(48)] }
    expect(who([{ numbers: turn(49) }], [{ ...priya, more: [turn(40)] }]).length).toBe(1)
    expect(who([{ numbers: turn(49) }], [learned])).toEqual([])
  })
})

describe('which found faces teach the engine', () => {
  const found = (own: number) => ({ own })

  it('only faces alike enough to the registration photo, the most alike first', () => {
    expect(pickExamples([found(0.2), found(0.6), found(0.9), found(FACE_AURA_LEARN)]).map((f) => f.own)).toEqual([0.9, 0.6, FACE_AURA_LEARN])
  })

  it('the faces the studio confirmed come first, however little they looked like the registration photo', () => {
    const faces = [{ own: 0.9 }, { own: 0.2, confirmed: true }, { own: 0.6 }, { own: 0.1, confirmed: true }, { own: 0.3 }]
    expect(pickExamples(faces).map((f) => f.own)).toEqual([0.2, 0.1, 0.9, 0.6])
  })

  it('the studio’s faces take at most half the room when others are waiting, and all of it when none are', () => {
    const studio = Array.from({ length: 30 }, (_, i) => ({ own: 0.1 + i * 0.01, confirmed: true }))
    const learned = Array.from({ length: 30 }, (_, i) => ({ own: 0.9 - i * 0.01 }))
    const mixed = pickExamples([...studio, ...learned], 16)
    expect(mixed).toHaveLength(16)
    expect(mixed.filter((f) => 'confirmed' in f)).toHaveLength(8)
    expect(pickExamples(studio, 16)).toHaveLength(16)
    // Spread across the studio's faces, not only the first ones.
    expect(Math.max(...pickExamples(studio, 4).map((f) => f.own))).toBeCloseTo(0.39, 5)
    expect(pickExamples(studio, 1)).toHaveLength(1)
    expect(pickExamples(studio, 0)).toEqual([])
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
