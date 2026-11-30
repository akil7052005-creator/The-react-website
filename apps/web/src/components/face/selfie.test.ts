import { describe, expect, it } from 'vitest'
import { BLURRY_BELOW, brightnessAndSharpness, DARK_BELOW } from './selfie'

const W = 40
const H = 40
const image = (f: (x: number, y: number) => number) => Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)))

describe('selfie check on the phone', () => {
  it('a dark photo is too dark', () => {
    expect(brightnessAndSharpness(image(() => 20), W, H).brightness).toBeLessThan(DARK_BELOW)
  })
  it('a flat (featureless) photo is too blurry; a detailed one is sharp', () => {
    expect(brightnessAndSharpness(image(() => 128), W, H).sharpness).toBeLessThan(BLURRY_BELOW)
    const detailed = brightnessAndSharpness(image((x, y) => ((x + y) % 2 ? 220 : 40)), W, H)
    expect(detailed.sharpness).toBeGreaterThan(BLURRY_BELOW)
    expect(detailed.brightness).toBeGreaterThan(DARK_BELOW)
  })
})
