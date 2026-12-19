import { describe, expect, it } from 'vitest'
import { GUIDE_VIDEOS } from './guideVideos'

// The guide videos are plain files in public/videos. These checks keep the list and the files in step.
const files = import.meta.glob('../../public/videos/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>
const has = (url: string) => Object.keys(files).some((f) => f.endsWith(url.replace('/videos/', '/')))

describe('guide videos', () => {
  it('has at least one, with a unique key and a label', () => {
    expect(GUIDE_VIDEOS.length).toBeGreaterThan(0)
    expect(new Set(GUIDE_VIDEOS.map((g) => g.key)).size).toBe(GUIDE_VIDEOS.length)
    for (const g of GUIDE_VIDEOS) expect(g.label.length).toBeGreaterThan(3)
  })
  it('every video and poster is a file in public/videos, under /videos/', () => {
    for (const g of GUIDE_VIDEOS) {
      expect(g.src).toMatch(/^\/videos\/[a-z0-9-]+\.mp4$/)
      expect(g.poster).toMatch(/^\/videos\/[a-z0-9-]+\.jpg$/)
      expect(has(g.src), g.src).toBe(true)
      expect(has(g.poster), g.poster).toBe(true)
    }
  })
  it('no file in public/videos is left out of the list', () => {
    const listed = new Set<string>(GUIDE_VIDEOS.flatMap((g) => [g.src, g.poster]))
    for (const f of Object.keys(files)) expect(listed.has('/videos/' + f.split('/').pop()), f).toBe(true)
  })
})
