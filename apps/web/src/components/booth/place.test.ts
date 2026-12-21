import { describe, expect, it } from 'vitest'
import { FILTERS } from './art'
import { coverCrop, placeFace, placement } from './place'

const video = { w: 1600, h: 1200 }
const out = { w: 900, h: 1200 }

/** A level face in the middle of the camera picture, its eyes 160 px apart. */
function mesh() {
  const points = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }))
  const set = (i: number, x: number, y: number) => (points[i] = { x: x / video.w, y: y / video.h })
  for (const [i, x] of [[33, 700], [133, 740], [362, 860], [263, 900]]) set(i, x, 500)
  set(234, 650, 560)
  set(454, 950, 560)
  set(10, 800, 380)
  set(152, 800, 760)
  return points
}

describe('the booth picture', () => {
  it('takes the middle of the camera picture', () => {
    expect(coverCrop(video, out)).toEqual({ x: 350, y: 0, w: 900, h: 1200 })
  })

  it('mirrors a face, as a mirror does', () => {
    const seen = placeFace(mesh(), video, coverCrop(video, out), out)!
    expect(seen.eyes).toEqual({ x: 450, y: 500 })
    expect(seen.eyeDistance).toBeCloseTo(160)
    expect(seen.angle).toBeCloseTo(0)
    expect(seen.size).toBe(300)
    expect(placeFace(mesh(), video, coverCrop(video, out), out, false)!.chin).toEqual({ x: 450, y: 760 })
  })

  it('sizes a filter part by the face it follows', () => {
    const face = placeFace(mesh(), video, coverCrop(video, out), out)!
    expect(placement('head', face)).toMatchObject({ to: face.eyes, scale: 1.5 })
    expect(placement('chin', face).to).toEqual(face.chin)
    expect(placement('eyes', face).scale).toBeCloseTo(160 / 74)
  })

  it('has no face without its points', () => {
    expect(placeFace([], video, coverCrop(video, out), out)).toBeNull()
  })

  it('has a name and its own id for every filter', () => {
    expect(new Set(FILTERS.map((f) => f.id)).size).toBe(FILTERS.length)
    expect(FILTERS.every((f) => f.name && (f.id === 'none' || (f.group && f.parts.length)))).toBe(true)
  })

  it('gives every picture an address and a size', () => {
    const pictures = FILTERS.flatMap((f) => f.parts.flatMap((p) => p.shapes.flatMap((s) => s.picture ?? [])))
    expect(pictures.length).toBeGreaterThan(0)
    expect(pictures.every((p) => p.src && p.w > 0 && p.h > 0 && Number.isFinite(p.x + p.y + p.tilt))).toBe(true)
  })
})
