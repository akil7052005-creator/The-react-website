import { describe, expect, it } from 'vitest'
import { FACE_LENGTH, levelFace, toLength, type Point } from './level'

/** 68 landmarks of an upright face: only the eyes (36-47) and mouth (48-67) matter. */
const upright: Point[] = Array.from({ length: 68 }, (_, i) => (i >= 36 && i < 42 ? { x: 180, y: 200 } : i >= 42 && i < 48 ? { x: 220, y: 200 } : { x: 200, y: 245 }))

const tilt = (points: Point[], degrees: number) => {
  const a = (degrees * Math.PI) / 180
  return points.map((p) => ({ x: 200 + (p.x - 200) * Math.cos(a) - (p.y - 200) * Math.sin(a), y: 200 + (p.x - 200) * Math.sin(a) + (p.y - 200) * Math.cos(a) }))
}

describe('turning a face upright', () => {
  it('leaves an upright face as it is', () => {
    const face = levelFace(upright)
    expect(face.angle).toBeCloseTo(0)
    // Eye to mouth = 49.24; the square is 1 / 0.45 of that, placed about the middle of eyes and mouth.
    expect(face).toMatchObject({ side: 109, x: 145, y: 168 })
  })

  it('finds the tilt and cuts the same square', () => {
    for (const degrees of [-35, 20]) {
      const face = levelFace(tilt(upright, degrees))
      expect((face.angle * 180) / Math.PI).toBeCloseTo(degrees)
      expect(Math.abs(face.side - 109)).toBeLessThanOrEqual(1)
    }
  })
})

describe('the numbers of a face', () => {
  it('are stretched to one length without changing their direction', () => {
    const out = toLength(new Float32Array([3, 4]))
    expect(Math.hypot(...out)).toBeCloseTo(FACE_LENGTH)
    expect(out[1] / out[0]).toBeCloseTo(4 / 3)
    expect(Array.from(toLength(new Float32Array([0, 0])))).toEqual([0, 0])
  })
})
