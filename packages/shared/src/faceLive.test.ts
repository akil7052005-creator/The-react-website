import { describe, expect, it } from 'vitest'
import { FACE_LIVE_AURA_MIN, FACE_LIVE_DISTANCE_MAX, faceLiveShows, type LiveMatch } from './faceLive'

const base: LiveMatch = { source: 'ai', basis: 'aura', confirmed: false, doubtful: false, removed: false, similarity: 0.7, distance: null }

describe('which photos the live gallery shows before the studio has reviewed a guest', () => {
  it('has limits stricter than "sure"', () => {
    expect(FACE_LIVE_AURA_MIN).toBe(0.56)
    expect(FACE_LIVE_DISTANCE_MAX).toBe(0.4)
  })

  it('shows an Accurate-engine photo only well above the sure limit', () => {
    expect(faceLiveShows({ ...base, similarity: 0.56 })).toBe(true)
    expect(faceLiveShows({ ...base, similarity: 0.7 })).toBe(true)
    expect(faceLiveShows({ ...base, similarity: 0.55 })).toBe(false)
    expect(faceLiveShows({ ...base, similarity: 0.5 })).toBe(false)
    expect(faceLiveShows({ ...base, similarity: null })).toBe(false)
  })

  it('shows a standard-engine photo only well inside the sure distance', () => {
    const face = { ...base, basis: 'face', similarity: null }
    expect(faceLiveShows({ ...face, distance: 0.3 })).toBe(true)
    expect(faceLiveShows({ ...face, distance: 0.4 })).toBe(true)
    expect(faceLiveShows({ ...face, distance: 0.41 })).toBe(false)
    expect(faceLiveShows({ ...face, distance: 0.47 })).toBe(false)
    expect(faceLiveShows({ ...face, distance: null })).toBe(false)
    expect(faceLiveShows({ ...face, basis: 'checked', distance: 0.35 })).toBe(true)
  })

  it('never shows a doubtful or removed photo, or one found only by what the guest wears', () => {
    expect(faceLiveShows({ ...base, doubtful: true })).toBe(false)
    expect(faceLiveShows({ ...base, removed: true })).toBe(false)
    expect(faceLiveShows({ ...base, basis: 'look', similarity: null, distance: 0.2 })).toBe(false)
    expect(faceLiveShows({ ...base, basis: 'veto', distance: 0.2 })).toBe(false)
    expect(faceLiveShows({ ...base, doubtful: true, confirmed: true })).toBe(false)
  })

  it('shows what the studio confirmed or added by hand, whatever the score', () => {
    expect(faceLiveShows({ ...base, similarity: 0.45, confirmed: true })).toBe(true)
    expect(faceLiveShows({ ...base, basis: 'face', similarity: null, distance: null, source: 'manual' })).toBe(true)
  })
})
