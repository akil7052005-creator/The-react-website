import { describe, expect, it } from 'vitest'
import { galleryRefreshMs, LIVE_REFRESH_MS, SHARED_REFRESH_MS } from './galleryRefresh'

describe('galleryRefreshMs: how often a guest’s open link page asks for changes', () => {
  it('a live page, or one waiting to be shared, asks every 45 seconds', () => {
    expect(galleryRefreshMs({ live: true })).toBe(LIVE_REFRESH_MS)
    expect(galleryRefreshMs({ waiting: true })).toBe(LIVE_REFRESH_MS)
    expect(LIVE_REFRESH_MS).toBe(45_000)
  })

  it('a page the studio has already shared keeps asking (a missed photo added, a wrong one taken off), just less often', () => {
    expect(galleryRefreshMs({})).toBe(SHARED_REFRESH_MS)
    expect(SHARED_REFRESH_MS).toBeGreaterThan(LIVE_REFRESH_MS)
  })

  it('before the first answer it uses the shared-page wait (the page shows a spinner then)', () => {
    expect(galleryRefreshMs(undefined)).toBe(SHARED_REFRESH_MS)
  })
})
