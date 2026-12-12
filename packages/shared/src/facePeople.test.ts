import { describe, expect, it } from 'vitest'
import {
  allocateFaces,
  FACE_DESCRIPTOR_BASE64_LENGTH,
  FACE_MORE_PENALTY,
  faceConfirmSchema,
  faceGuestFolderName,
  faceGuestLabel,
  facePeopleScanSchema,
  facePeopleSelfieSchema,
  faceRejectSchema,
  pickMoreFaces,
} from './facePeople'

/** Who each face is, without how far it was. */
const who = (...args: Parameters<typeof allocateFaces>) => allocateFaces(...args).map(({ own: _own, ...rest }) => rest)

describe('which guest a face is', () => {
  const priya = { id: 'priya', descriptors: [[0, 0, 0]] }
  const arun = { id: 'arun', descriptors: [[2, 0, 0]] }

  it('sure when close, doubtful when only nearly, nobody when further', () => {
    expect(who([{ descriptor: [0.4, 0, 0] }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(who([{ descriptor: [0.55, 0, 0] }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ descriptor: [0.7, 0, 0] }], [priya, arun])).toEqual([])
    expect(who([{ descriptor: [0.1, 0, 0] }], [])).toEqual([])
  })

  it('doubtful when another guest is nearly as close, or the face is tiny or blurry', () => {
    const twin = { id: 'twin', descriptors: [[0.82, 0, 0]] }
    expect(who([{ descriptor: [0.4, 0, 0] }], [priya, twin])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ descriptor: [0.1, 0, 0], low: true }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
  })

  it('compares with each of a guest’s photos separately', () => {
    const two = { id: 'priya', descriptors: [[0, 0, 0], [0, 3, 0]] }
    expect(who([{ descriptor: [0, 2.9, 0] }], [two])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
  })

  it('a guest is in one photo once: the closer face gets them', () => {
    expect(who([{ descriptor: [0.3, 0, 0] }, { descriptor: [0.1, 0, 0] }], [priya])).toEqual([{ face: 1, guest: 'priya', doubtful: false }])
  })

  it('a face whose closest guest is already taken is never sure of the next', () => {
    const near = { id: 'near', descriptors: [[0.5, 0, 0]] }
    const out = who([{ descriptor: [0, 0, 0] }, { descriptor: [0.05, 0, 0] }], [priya, near])
    expect(out).toEqual([
      { face: 0, guest: 'priya', doubtful: false },
      { face: 1, guest: 'near', doubtful: true },
    ])
  })
})

describe('a guest’s other photos at the event', () => {
  const priya = { id: 'priya', descriptors: [[0, 0, 0]], more: [[0.45, 0, 0]] }

  it('a face far from the registration photo but close to a found one is sure', () => {
    const out = allocateFaces([{ descriptor: [0.8, 0, 0] }], [priya])
    expect(out).toMatchObject([{ face: 0, guest: 'priya', doubtful: false }])
    // The distance reported is from the registration photo, not from the found face.
    expect(out[0].own).toBeCloseTo(0.8)
    expect(who([{ descriptor: [0.8, 0, 0] }], [{ id: 'priya', descriptors: [[0, 0, 0]] }])).toEqual([])
  })

  it('a found face counts a little less than a registration photo', () => {
    // 0.46 from the found face = 0.50 once the penalty is added: nearly, not surely.
    expect(FACE_MORE_PENALTY).toBeGreaterThan(0)
    expect(who([{ descriptor: [0.91, 0, 0] }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ descriptor: [1.2, 0, 0] }], [priya])).toEqual([])
  })

  it('does not make a tiny face or another guest’s close face sure', () => {
    const arun = { id: 'arun', descriptors: [[1.2, 0, 0]] }
    expect(who([{ descriptor: [0.8, 0, 0], low: true }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(who([{ descriptor: [0.8, 0, 0] }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
  })

  it('picks the confirmed faces first, then a spread from the closest to the furthest', () => {
    const faces = Array.from({ length: 40 }, (_, i) => ({ distance: i / 100, confirmed: i === 39 }))
    const picked = pickMoreFaces(faces, 8)
    expect(picked).toHaveLength(8)
    expect(picked[0].confirmed).toBe(true)
    const rest = picked.slice(1).map((f) => f.distance!)
    expect(rest[0]).toBe(0)
    expect(rest.at(-1)).toBeCloseTo(0.38)
    expect([...rest].sort((a, b) => a - b)).toEqual(rest)
    expect(pickMoreFaces(faces.slice(0, 5), 8)).toHaveLength(5)
    expect(pickMoreFaces([], 8)).toEqual([])
  })
})

describe('face people requests and names', () => {
  const descriptor = `${'A'.repeat(FACE_DESCRIPTOR_BASE64_LENGTH - 1)}=`
  const photoId = '3b241101-e2bb-4255-8caf-4136c566a962'

  it('accepts one photo with its faces and refuses wrong face data', () => {
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor, low: true }] }).success).toBe(true)
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor: 'AAAA' }] }).success).toBe(false)
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: Array(101).fill({ box: [0, 0, 1, 1], descriptor }) }).success).toBe(false)
    expect(facePeopleSelfieSchema.safeParse({ guestId: photoId, descriptor, descriptor2: null }).success).toBe(true)
    expect(faceConfirmSchema.safeParse({ photoIds: [] }).success).toBe(false)
    // "Delete all" on the please-check screen: a list of real photo ids, at least one.
    expect(faceRejectSchema.safeParse({ photoIds: [photoId] }).success).toBe(true)
    expect(faceRejectSchema.safeParse({ photoIds: [] }).success).toBe(false)
    expect(faceRejectSchema.safeParse({ photoIds: ['x'] }).success).toBe(false)
    expect(faceRejectSchema.safeParse({ photoIds: Array(501).fill(photoId) }).success).toBe(false)
  })

  it('numbers a guest and names their folder safely', () => {
    expect(faceGuestLabel({ number: 2, name: 'Ravi' })).toBe('2 · Ravi')
    expect(faceGuestFolderName({ number: 1, name: 'Ravi K./..', phone: '+919840012345' })).toBe('1 - Ravi K - 9840012345')
  })
})
