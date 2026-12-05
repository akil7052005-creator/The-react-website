import { describe, expect, it } from 'vitest'
import { allocateFaces, FACE_DESCRIPTOR_BASE64_LENGTH, faceConfirmSchema, faceGuestFolderName, faceGuestLabel, facePeopleScanSchema, facePeopleSelfieSchema } from './facePeople'

describe('which guest a face is', () => {
  const priya = { id: 'priya', descriptors: [[0, 0, 0]] }
  const arun = { id: 'arun', descriptors: [[2, 0, 0]] }

  it('sure when close, doubtful when only nearly, nobody when further', () => {
    expect(allocateFaces([{ descriptor: [0.4, 0, 0] }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
    expect(allocateFaces([{ descriptor: [0.55, 0, 0] }], [priya, arun])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(allocateFaces([{ descriptor: [0.7, 0, 0] }], [priya, arun])).toEqual([])
    expect(allocateFaces([{ descriptor: [0.1, 0, 0] }], [])).toEqual([])
  })

  it('doubtful when another guest is nearly as close, or the face is tiny or blurry', () => {
    const twin = { id: 'twin', descriptors: [[0.82, 0, 0]] }
    expect(allocateFaces([{ descriptor: [0.4, 0, 0] }], [priya, twin])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
    expect(allocateFaces([{ descriptor: [0.1, 0, 0], low: true }], [priya])).toEqual([{ face: 0, guest: 'priya', doubtful: true }])
  })

  it('compares with each of a guest’s photos separately', () => {
    const two = { id: 'priya', descriptors: [[0, 0, 0], [0, 3, 0]] }
    expect(allocateFaces([{ descriptor: [0, 2.9, 0] }], [two])).toEqual([{ face: 0, guest: 'priya', doubtful: false }])
  })

  it('a guest is in one photo once: the closer face gets them', () => {
    expect(allocateFaces([{ descriptor: [0.3, 0, 0] }, { descriptor: [0.1, 0, 0] }], [priya])).toEqual([{ face: 1, guest: 'priya', doubtful: false }])
  })

  it('a face whose closest guest is already taken is never sure of the next', () => {
    const near = { id: 'near', descriptors: [[0.5, 0, 0]] }
    const out = allocateFaces([{ descriptor: [0, 0, 0] }, { descriptor: [0.05, 0, 0] }], [priya, near])
    expect(out).toEqual([
      { face: 0, guest: 'priya', doubtful: false },
      { face: 1, guest: 'near', doubtful: true },
    ])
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
  })

  it('numbers a guest and names their folder safely', () => {
    expect(faceGuestLabel({ number: 2, name: 'Ravi' })).toBe('2 · Ravi')
    expect(faceGuestFolderName({ number: 1, name: 'Ravi K./..', phone: '+919840012345' })).toBe('1 - Ravi K - 9840012345')
  })
})
