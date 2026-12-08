import { describe, expect, it } from 'vitest'
import {
  allocateByLook,
  colourHistogram,
  FACE_MORE_AGAIN_MAX,
  LOOK_BASE64_LENGTH,
  LOOK_BYTES,
  LOOK_HAIR_HUES,
  LOOK_MARGIN,
  LOOK_MATCH_MAX,
  LOOK_TORSO_HUES,
  lookDistance,
  lookFromRegions,
  lookRegions,
  type LookFace,
  type LookGuest,
} from './faceLook'
import { FACE_MORE_MAX, facePeopleScanSchema, FACE_DESCRIPTOR_BASE64_LENGTH } from './facePeople'

/** `n` pixels of one colour, as a canvas gives them. */
const pixels = (r: number, g: number, b: number, n = 144) => Array.from({ length: n }, () => [r, g, b, 255]).flat()
const RED = [200, 30, 40]
const BLUE = [30, 60, 200]
const BLACK = [10, 10, 10]
const SKIN_BROWN = [90, 60, 40]
const look = (hair: number[], torso: number[]) => lookFromRegions(pixels(hair[0], hair[1], hair[2]), pixels(torso[0], torso[1], torso[2]))!

describe('the colours beside a face', () => {
  it('counts the share of pixels in each colour bin', () => {
    const h = colourHistogram([...pixels(10, 10, 10, 3), ...pixels(250, 250, 250, 1)], LOOK_TORSO_HUES)
    expect(h).toHaveLength(3 + LOOK_TORSO_HUES * 2)
    expect(h[0]).toBeCloseTo(0.75) // dark
    expect(h[1]).toBeCloseTo(0.25) // light
    expect(h.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    expect(colourHistogram(pixels(128, 128, 128), LOOK_HAIR_HUES)[2]).toBe(1) // grey
    // Red and blue land in different hue bins; the same colour lighter or darker splits in two.
    const red = colourHistogram(pixels(...(RED as [number, number, number])), LOOK_TORSO_HUES)
    const blue = colourHistogram(pixels(...(BLUE as [number, number, number])), LOOK_TORSO_HUES)
    expect(red.findIndex((x) => x === 1)).not.toBe(blue.findIndex((x) => x === 1))
    expect(colourHistogram([], 6).every((x) => x === 0)).toBe(true)
    expect(colourHistogram(pixels(200, 30, 40, 4).map((v, i) => (i % 4 === 3 ? 0 : v)), 6).every((x) => x === 0)).toBe(true) // see-through pixels are ignored
  })

  it('a look is the hair and the clothes, as bytes; no clothes, no look', () => {
    const l = look(BLACK, RED)
    expect(l).toHaveLength(LOOK_BYTES)
    expect(Math.ceil(LOOK_BYTES / 3) * 4).toBe(LOOK_BASE64_LENGTH)
    expect(l.slice(0, 2)).toEqual([1, 1])
    expect(l.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)).toBe(true)
    expect(lookFromRegions(pixels(10, 10, 10), null)).toBeNull()
    expect(lookFromRegions(null, pixels(10, 10, 10))!.slice(0, 2)).toEqual([0, 1])
  })

  it('the same colours are 0 apart; different clothes are far apart; hair counts less than clothes', () => {
    expect(lookDistance(look(BLACK, RED), look(BLACK, RED))).toBe(0)
    expect(lookDistance(look(BLACK, RED), look(BLACK, BLUE))!).toBeGreaterThan(0.6)
    const sameClothes = lookDistance(look(BLACK, RED), look(SKIN_BROWN, RED))!
    const sameHair = lookDistance(look(BLACK, RED), look(BLACK, BLUE))!
    expect(sameClothes).toBeGreaterThan(0)
    expect(sameClothes).toBeLessThan(sameHair)
    // No clothes read = nothing to compare.
    expect(lookDistance(look(BLACK, RED), [...look(BLACK, RED).slice(0, 1), 0, ...look(BLACK, RED).slice(2)])).toBeNull()
    expect(lookDistance([1, 2, 3], look(BLACK, RED))).toBeNull()
    // Clothes alone when the hair of one could not be read.
    const noHair = lookFromRegions(null, pixels(200, 30, 40))!
    expect(lookDistance(noHair, look(BLACK, RED))).toBe(0)
  })
})

describe('where the clothes and hair are', () => {
  it('reads the hair above the face and the clothes below it', () => {
    const r = lookRegions({ x: 400, y: 300, width: 100, height: 120 }, 1000, 1000)
    expect(r.hair!.y).toBeLessThan(300)
    expect(r.hair!.y + r.hair!.height).toBeLessThan(330)
    expect(r.torso!.y).toBeGreaterThan(420)
    expect(r.torso!.x).toBeLessThan(400)
    expect(r.torso!.x + r.torso!.width).toBeGreaterThan(500)
  })

  it('has no clothes where the picture ends right below the face, and no hair where it ends above', () => {
    expect(lookRegions({ x: 400, y: 800, width: 100, height: 120 }, 1000, 1000).torso).toBeNull()
    expect(lookRegions({ x: 400, y: 5, width: 100, height: 120 }, 1000, 1000).hair).toBeNull()
    // A little cut off at the side is still enough.
    expect(lookRegions({ x: 10, y: 300, width: 100, height: 120 }, 1000, 1000).torso).not.toBeNull()
  })
})

describe('which guest each face may be, by what they wear', () => {
  const ravi: LookGuest = { id: 'ravi', looks: [look(BLACK, RED), look(BLACK, RED)], open: true }
  const sara: LookGuest = { id: 'sara', looks: [look(SKIN_BROWN, BLUE)], open: true }
  const face = (l: number[] | null, open = true): LookFace => ({ look: l, open })

  it('gives a face to the guest whose clothes it matches, when nobody else in the photo wears them', () => {
    const out = allocateByLook([face(look(BLACK, RED)), face(look(SKIN_BROWN, [60, 160, 60]))], [ravi, sara])
    expect(out).toEqual([{ face: 0, guest: 'ravi', distance: 0 }])
  })

  it('is never sure of a colour that many people wear', () => {
    // Two faces in the same red: neither stands out for Ravi.
    expect(allocateByLook([face(look(BLACK, RED)), face(look(BLACK, RED))], [ravi, sara])).toEqual([])
    // Two guests in the same red: the face could be either.
    const twin: LookGuest = { id: 'twin', looks: [look(BLACK, RED)], open: true }
    expect(allocateByLook([face(look(BLACK, RED))], [ravi, twin])).toEqual([])
    // A guest who can't be given the photo (already in it) still counts as a possible match, so it stays undecided.
    expect(allocateByLook([face(look(BLACK, RED))], [ravi, { ...twin, open: false }])).toEqual([])
  })

  it('a face or guest that is not open is only compared with, never given', () => {
    expect(allocateByLook([face(look(BLACK, RED), false)], [ravi])).toEqual([])
    expect(allocateByLook([face(look(BLACK, RED))], [{ ...ravi, open: false }])).toEqual([])
    // A face with no look, and a guest with no looks, never match.
    expect(allocateByLook([face(null)], [ravi])).toEqual([])
    expect(allocateByLook([face(look(BLACK, RED))], [{ ...ravi, looks: [] }])).toEqual([])
  })

  it('refuses a weak match', () => {
    expect(LOOK_MATCH_MAX).toBeLessThan(0.5)
    expect(LOOK_MARGIN).toBeGreaterThan(0)
    expect(allocateByLook([face(look(BLACK, BLUE))], [ravi])).toEqual([])
  })

  it('each guest and each face is used once', () => {
    const out = allocateByLook([face(look(BLACK, RED)), face(look(SKIN_BROWN, BLUE))], [ravi, sara])
    expect(out.map((a) => [a.face, a.guest])).toEqual([
      [0, 'ravi'],
      [1, 'sara'],
    ])
  })
})

describe('looking again', () => {
  it('compares with more of a guest’s found faces than Find guests does', () => {
    expect(FACE_MORE_AGAIN_MAX).toBeGreaterThan(FACE_MORE_MAX)
  })

  it('the scan request may carry a look and the again flag, and refuses a wrong look', () => {
    const descriptor = `${'A'.repeat(FACE_DESCRIPTOR_BASE64_LENGTH - 1)}=`
    const photoId = '3b241101-e2bb-4255-8caf-4136c566a962'
    const ok = `${'A'.repeat(LOOK_BASE64_LENGTH - 1)}=`
    const base = { photoId, aspect: 1.5 }
    expect(facePeopleScanSchema.safeParse({ ...base, again: true, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor, look: ok }] }).success).toBe(true)
    expect(facePeopleScanSchema.safeParse({ ...base, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor }] }).success).toBe(true)
    expect(facePeopleScanSchema.safeParse({ ...base, faces: [{ box: [0.1, 0.1, 0.2, 0.3], descriptor, look: 'AAAA' }] }).success).toBe(false)
    expect(facePeopleScanSchema.safeParse({ ...base, again: 'yes', faces: [] }).success).toBe(false)
  })
})
