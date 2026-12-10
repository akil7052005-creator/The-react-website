import { describe, expect, it } from 'vitest'
import { judgePhoto, type CheckedFace } from './selfieCheck'

const size = { width: 900, height: 1200 }
const fine = () => ({ brightness: 130, sharpness: 80 })

/** A face `height` tall whose nose sits at `nose` between the eyes (0.5 = facing the camera). */
const face = (height = 500, nose = 0.5, score = 0.95): CheckedFace => {
  const points = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }))
  points[36] = { x: 300, y: 400 }
  points[45] = { x: 500, y: 400 }
  points[30] = { x: 300 + 200 * nose, y: 500 }
  return { score, box: { x: 200, y: 200, width: height * 0.8, height }, points }
}

describe('a guest’s photo', () => {
  it('good: one clear face, near, facing the camera', () => {
    expect(judgePhoto([face()], size, fine)).toEqual({ verdict: 'good' })
    // Someone small far behind doesn't count.
    expect(judgePhoto([face(), face(120)], size, fine)).toEqual({ verdict: 'good' })
  })

  it('asks for a second when it is usable but not good enough', () => {
    expect(judgePhoto([face(260)], size, fine).verdict).toBe('second') // small
    expect(judgePhoto([face(500, 0.72)], size, fine).verdict).toBe('second') // turned
    expect(judgePhoto([face()], size, () => ({ brightness: 70, sharpness: 80 })).verdict).toBe('second') // shaded
    expect(judgePhoto([face(500, 0.5, 0.6)], size, fine).verdict).toBe('second') // hard to see
  })

  it('accepts someone standing behind, and says where to cut so they are left out', () => {
    // 330 tall behind 500 tall: well under half the area of the guest's face, but clearly visible.
    const r = judgePhoto([face(), face(330)], size, fine)
    expect(r.verdict).toBe('good')
    expect(r.crop).toEqual({ x: 200 / 900, y: 200 / 1200, width: 400 / 900, height: 500 / 1200 })
  })

  it('says when the other person is still too large to leave in', () => {
    expect(judgePhoto([face(), face(330)], size, fine).crowded).toBe(true)
    expect(judgePhoto([face(), face(260)], size, fine).crowded).toBeUndefined()
  })

  it('refuses a photo that is not clear, and says why', () => {
    const why = (...args: Parameters<typeof judgePhoto>) => {
      const r = judgePhoto(...args)
      return r.verdict === 'refuse' ? r.problem : r.verdict
    }
    expect(why([], size, fine)).toBe('no_face')
    expect(why([face(), face(450)], size, fine)).toBe('two_faces')
    expect(why([face(150)], size, fine)).toBe('far')
    expect(why([face(500, 0.9)], size, fine)).toBe('turned')
    expect(why([face()], size, () => ({ brightness: 30, sharpness: 80 }))).toBe('dark')
    expect(why([face()], size, () => ({ brightness: 130, sharpness: 3 }))).toBe('blurry')
  })
})
