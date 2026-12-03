import { describe, expect, it } from 'vitest'
import { addToMean, assignFaces, closestGuest, FACE_DESCRIPTOR_BASE64_LENGTH, facePeopleScanSchema, facePersonLabel, facePersonUpdateSchema, meanDescriptor } from './facePeople'

describe('face grouping', () => {
  const a = [0, 0, 0]
  const b = [1, 0, 0]

  it('a face joins the closest group within the limit, otherwise starts a new one', () => {
    expect(assignFaces([a, b], [[0.9, 0, 0], [0.1, 0, 0], [0, 5, 0]])).toEqual([1, 0, null])
    expect(assignFaces([], [a, b])).toEqual([null, null])
  })

  it('two faces of one photo never join the same group', () => {
    expect(assignFaces([a], [[0.2, 0, 0], [0.1, 0, 0]])).toEqual([null, 0])
  })

  it('keeps the group mean', () => {
    expect(meanDescriptor([a, b])).toEqual([0.5, 0, 0])
    expect(addToMean([0.5, 0, 0], 2, [2, 0, 0])).toEqual([1, 0, 0])
  })

  it('names a group only from a close selfie', () => {
    const guests = [{ id: 'x', descriptor: [0.4, 0, 0] }, { id: 'y', descriptor: [0.2, 0, 0] }]
    expect(closestGuest(a, guests)?.id).toBe('y')
    expect(closestGuest([0, 2, 0], guests)).toBeNull()
  })
})

describe('face people requests', () => {
  const descriptor = `${'A'.repeat(FACE_DESCRIPTOR_BASE64_LENGTH - 1)}=`
  const photoId = '3b241101-e2bb-4255-8caf-4136c566a962'

  it('accepts one photo with its faces and refuses wrong face data', () => {
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor }] }).success).toBe(true)
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor: 'AAAA' }] }).success).toBe(false)
    expect(facePeopleScanSchema.safeParse({ photoId, aspect: 1.5, faces: Array(101).fill({ box: [0, 0, 1, 1], descriptor }) }).success).toBe(false)
  })

  it('cleans a typed name and labels a group', () => {
    expect(facePersonUpdateSchema.parse({ name: '  Meena <b> ' }).name).toBe('Meena b')
    expect(facePersonUpdateSchema.parse({ guestId: null })).toEqual({ guestId: null })
    expect(facePersonLabel({ number: 3, name: '', guestName: null })).toBe('Person 3')
    expect(facePersonLabel({ number: 3, name: 'Aunt', guestName: 'Kavin' })).toBe('Kavin')
  })
})
