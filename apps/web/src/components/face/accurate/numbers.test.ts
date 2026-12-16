import { describe, expect, it } from 'vitest'
import { faceSimilarity } from '@weddyzone/shared'
import { addReadings, joinReadings, SFACE_SHARE, sfaceInput } from './numbers'

/** `length` numbers of which only the two first are used: a direction `degrees` round, so likeness is the angle's cosine. */
const turned = (length: number, degrees: number, size = 1) => {
  const v = new Float32Array(length)
  v[0] = size * Math.cos((degrees * Math.PI) / 180)
  v[1] = size * Math.sin((degrees * Math.PI) / 180)
  return v
}
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180)

describe('the two models’ readings of a face, joined', () => {
  it('compares as each model’s likeness in its share, whatever length a model’s own numbers have', () => {
    const a = joinReadings(turned(512, 0, 7), turned(128, 0, 0.2))
    const b = joinReadings(turned(512, 60, 3), turned(128, 30, 11))
    expect(a).toHaveLength(640)
    expect(faceSimilarity(a, a)).toBeCloseTo(1, 5)
    expect(faceSimilarity(a, b)).toBeCloseTo((1 - SFACE_SHARE) * cos(60) + SFACE_SHARE * cos(30), 5)
  })

  it('adds a mirrored reading model by model, so each keeps its share', () => {
    const plain = joinReadings(turned(512, 0), turned(128, 0))
    const mirrored = joinReadings(turned(512, 40), turned(128, 80))
    const sum = addReadings(plain, mirrored)
    // AuraFace's part now points half way between 0 and 40 degrees, SFace's half way between 0 and 80.
    const like = joinReadings(turned(512, 20), turned(128, 40))
    expect(faceSimilarity(sum, like)).toBeCloseTo(1, 5)
  })

  it('gives SFace the plain 0 to 255 picture back from AuraFace’s -1 to 1', () => {
    expect([...sfaceInput(Float32Array.from([-1, 0, 1]))]).toEqual([0, 127.5, 255])
  })
})
