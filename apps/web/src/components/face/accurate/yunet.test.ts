import { describe, expect, it } from 'vitest'
import { alignFive } from '../alignment'
import { decode, detectionEdges, mirrored, oneEach, oneEachAcross, overlap, padded, scaled, toInput, type Found, type Heads } from './yunet'

const face = (x: number, y: number, w: number, h: number, score = 0.9): Found => ({ x, y, w, h, score, points: [{ x: x + w * 0.3, y: y + h * 0.4 }, { x: x + w * 0.7, y: y + h * 0.4 }, { x: x + w / 2, y: y + h * 0.6 }, { x: x + w * 0.35, y: y + h * 0.8 }, { x: x + w * 0.65, y: y + h * 0.8 }] })

/** YuNet's answer for a 64 x 64 picture with nothing in it. */
function empty(): Record<string, number[]> {
  const heads: Record<string, number[]> = {}
  for (const stride of [8, 16, 32]) {
    const cells = (64 / stride) ** 2
    heads[`cls_${stride}`] = new Array(cells).fill(0)
    heads[`obj_${stride}`] = new Array(cells).fill(0)
    heads[`bbox_${stride}`] = new Array(cells * 4).fill(0)
    heads[`kps_${stride}`] = new Array(cells * 10).fill(0)
  }
  return heads
}

describe('reading YuNet’s answer', () => {
  it('turns a place on the grid into a box and five points', () => {
    const heads = empty()
    // Stride 8: 8 columns. Row 2, column 3.
    const i = 2 * 8 + 3
    heads.cls_8[i] = 0.81
    heads.obj_8[i] = 1
    heads.bbox_8.splice(i * 4, 4, 0.5, 0.25, Math.log(2), Math.log(3))
    heads.kps_8.splice(i * 10, 10, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1)
    const [f, ...rest] = decode(heads as Heads, 64)
    expect(rest).toEqual([])
    // Middle (3.5, 2.25) x 8 = (28, 18); width 2 x 8 = 16, height 3 x 8 = 24.
    expect([f.x, f.y, f.w, f.h].map((n) => Math.round(n * 1e6) / 1e6)).toEqual([20, 6, 16, 24])
    expect(f.score).toBeCloseTo(0.9)
    expect(f.points[0].x).toBeCloseTo((0.1 + 3) * 8)
    expect(f.points[0].y).toBeCloseTo((0.2 + 2) * 8)
    expect(f.points[4].x).toBeCloseTo((0.9 + 3) * 8)
    expect(f.points[4].y).toBeCloseTo((1 + 2) * 8)
  })

  it('reads the coarser grids with their own step', () => {
    const heads = empty()
    // Stride 32: 2 columns. Row 1, column 0.
    heads.cls_32[2] = 1
    heads.obj_32[2] = 1
    heads.bbox_32.splice(8, 4, 0, 0, 0, 0)
    const [f] = decode(heads as Heads, 64)
    // Stride 32, row 1, column 0: the middle is (0, 32) and the box is 32 wide around it.
    expect([f.x, f.y, f.w, f.h]).toEqual([-16, 16, 32, 32])
  })

  it('leaves out what is not sure enough, and refuses an answer it does not know', () => {
    const heads = empty()
    heads.cls_16[3] = 0.3
    heads.obj_16[3] = 1
    expect(decode(heads as Heads, 64)).toEqual([])
    expect(() => decode({} as Heads, 64)).toThrow(/unknown shape/)
  })
})

describe('keeping each face once', () => {
  it('measures how much two boxes share', () => {
    expect(overlap(face(0, 0, 10, 10), face(0, 0, 10, 10))).toBe(1)
    expect(overlap(face(0, 0, 10, 10), face(20, 20, 10, 10))).toBe(0)
    expect(overlap(face(0, 0, 10, 10), face(5, 0, 10, 10))).toBeCloseTo(50 / 150)
  })

  it('keeps the surest of boxes around the same face', () => {
    const kept = oneEach([face(0, 0, 10, 10, 0.7), face(1, 1, 10, 10, 0.95), face(50, 50, 10, 10, 0.8)])
    expect(kept.map((f) => f.score)).toEqual([0.95, 0.8])
  })

  it('across picture sizes, also drops a smaller box lying inside a surer one', () => {
    const big = face(0, 0, 100, 100, 0.95)
    const inside = face(30, 30, 20, 20, 0.7)
    expect(oneEach([big, inside])).toHaveLength(2)
    expect(oneEachAcross([big, inside])).toEqual([big])
    // A bigger but less sure box is not dropped for being around a smaller, surer one.
    expect(oneEachAcross([face(30, 30, 20, 20, 0.95), face(0, 0, 100, 100, 0.7)])).toHaveLength(2)
  })

  it('puts a face on a picture of another size', () => {
    const f = scaled(face(10, 20, 30, 40), 2)
    expect(f).toMatchObject({ x: 20, y: 40, w: 60, h: 80 })
    expect(f.points[2]).toEqual({ x: (10 + 15) * 2, y: (20 + 24) * 2 })
  })
})

describe('the pictures YuNet looks at', () => {
  it('looks at a big picture at three sizes, and a small one at fewer', () => {
    expect(detectionEdges(6000)).toEqual([1920, 960, 480])
    expect(detectionEdges(3200)).toEqual([1920, 960, 480])
    expect(detectionEdges(1000)).toEqual([1000, 500])
    expect(detectionEdges(300)).toEqual([300])
  })

  it('pads to multiples of 32', () => {
    expect([padded(1), padded(32), padded(33), padded(1920)]).toEqual([32, 32, 64, 1920])
  })

  it('lays the picture out as blue, green, red planes from 0 to 255 in a black frame', () => {
    // Two pixels: (10, 20, 30) and (40, 50, 60).
    const rgba = [10, 20, 30, 255, 40, 50, 60, 255]
    const input = toInput(rgba, { width: 2, height: 1 }, { width: 32, height: 32 })
    const plane = 32 * 32
    expect(input.length).toBe(3 * plane)
    expect([input[0], input[1]]).toEqual([30, 60])
    expect([input[plane], input[plane + 1]]).toEqual([20, 50])
    expect([input[2 * plane], input[2 * plane + 1]]).toEqual([10, 40])
    expect(input[2]).toBe(0)
    expect(input[32]).toBe(0)
  })
})

describe('lining a face up for AuraFace', () => {
  const TEMPLATE = [
    { x: 38.2946, y: 51.6963 },
    { x: 73.5318, y: 51.5014 },
    { x: 56.0252, y: 71.7366 },
    { x: 41.5493, y: 92.3655 },
    { x: 70.7299, y: 92.2041 },
  ]
  it('leaves a face already in place alone', () => {
    expect(alignFive(TEMPLATE).map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([1, 0, 0, 1, 0, 0])
  })
  it('scales and shifts a face that is twice the size and moved', () => {
    const [a, b, c, d, e, f] = alignFive(TEMPLATE.map((p) => ({ x: p.x * 2 + 100, y: p.y * 2 + 40 })))
    expect([a, b, c, d]).toEqual([expect.closeTo(0.5, 5), expect.closeTo(0, 5), expect.closeTo(0, 5), expect.closeTo(0.5, 5)])
    expect(e).toBeCloseTo(-50, 3)
    expect(f).toBeCloseTo(-20, 3)
  })
  it('turns a tilted face upright', () => {
    const angle = Math.PI / 12
    const tilted = TEMPLATE.map((p) => ({ x: Math.cos(angle) * p.x - Math.sin(angle) * p.y, y: Math.sin(angle) * p.x + Math.cos(angle) * p.y }))
    const [a, b] = alignFive(tilted)
    expect(a).toBeCloseTo(Math.cos(angle), 5)
    expect(b).toBeCloseTo(-Math.sin(angle), 5)
  })
})

describe('a face seen in a mirror', () => {
  it('turns every row of every colour back to front', () => {
    const input = Float32Array.from({ length: 12 }, (_, i) => i)
    expect([...mirrored(input, 2)]).toEqual([1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10])
    expect([...mirrored(mirrored(input, 2), 2)]).toEqual([...input])
  })
})
