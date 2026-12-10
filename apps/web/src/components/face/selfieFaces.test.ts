import { describe, expect, it } from 'vitest'
import { fromHalf, oneEach } from './engine'

const face = (x: number, y: number, size: number, score: number) => ({
  detection: { score, box: { x, y, width: size, height: size } },
  landmarks: { positions: [{ x: x + size / 2, y: y + size / 2 }] },
})

describe('looking again with space around a close selfie', () => {
  it('puts a face found on the half-size copy back where it is on the photo', () => {
    // A 400 x 800 photo sits at (100, 200), half size, on the second picture.
    expect(fromHalf(face(150, 300, 100, 0.9), 400, 800)).toMatchObject(face(100, 200, 200, 0.9))
  })

  it('keeps one of a face seen both times (the surer), and both of two people', () => {
    expect(oneEach([face(100, 100, 200, 0.6), face(110, 105, 200, 0.9), face(600, 100, 80, 0.8)]).map((f) => f.detection.score)).toEqual([0.9, 0.8])
  })
})
