import { describe, expect, it } from 'vitest'
import { facePairs } from './pairs'

/** Unit-length vectors pointing so many degrees away from the first axis, one after the other. */
const flat = (degrees: number[]) => Float32Array.from(degrees.flatMap((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]))

describe('the alike pairs of an event’s faces', () => {
  it('gives every alike pair once, whatever the rows are cut into', () => {
    const all = flat([0, 10, 90, 100, 200])
    const whole = facePairs(all, 2, 0, 5, 0.45)
    expect(whole.filter((_, k) => k % 3 !== 2)).toEqual([0, 1, 2, 3])
    expect([...facePairs(all, 2, 0, 2, 0.45), ...facePairs(all, 2, 2, 5, 0.45)]).toEqual(whole)
  })

  it('counts numbers beyond a multiple of four', () => {
    expect(facePairs(Float32Array.from([0.6, 0, 0, 0, 0.8, 0.6, 0, 0, 0, 0.8]), 5, 0, 2, 0.9)[2]).toBeCloseTo(1, 5)
  })
})
