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
    expect(judgePhoto([face()], size, fine)).toBe('good')
    // Someone small far behind doesn't count.
    expect(judgePhoto([face(), face(120)], size, fine)).toBe('good')
  })

  it('asks for a second when it is usable but not good enough', () => {
    expect(judgePhoto([face(260)], size, fine)).toBe('second') // small
    expect(judgePhoto([face(500, 0.72)], size, fine)).toBe('second') // turned
    expect(judgePhoto([face()], size, () => ({ brightness: 70, sharpness: 80 }))).toBe('second') // shaded
    expect(judgePhoto([face(500, 0.5, 0.6)], size, fine)).toBe('second') // hard to see
  })

  it('refuses a photo that is not clear', () => {
    expect(judgePhoto([], size, fine)).toBe('refuse')
    expect(judgePhoto([face(), face(450)], size, fine)).toBe('refuse') // two people
    expect(judgePhoto([face(150)], size, fine)).toBe('refuse')
    expect(judgePhoto([face(500, 0.9)], size, fine)).toBe('refuse') // side view
    expect(judgePhoto([face()], size, () => ({ brightness: 30, sharpness: 80 }))).toBe('refuse')
    expect(judgePhoto([face()], size, () => ({ brightness: 130, sharpness: 3 }))).toBe('refuse')
  })
})
