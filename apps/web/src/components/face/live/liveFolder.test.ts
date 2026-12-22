import { describe, expect, it } from 'vitest'
import type { DirEntryHandle, FileEntryHandle } from '../../selection/localCopy'
import { faceFinderNotice, isUploaded, LIVE_BATCH_MAX, LIVE_BATCH_WAIT_MS, LIVE_SCAN_MS, LIVE_TRIES, LiveWatch, walkImages, type Candidate } from './liveFolder'

const file = (name: string, size = 1000, lastModified = 1_000): FileEntryHandle => ({ kind: 'file', name, getFile: async () => ({ size, lastModified, name }) as unknown as File, createWritable: async () => ({ write: async () => undefined, close: async () => undefined }) })
const dir = (name: string, entries: (DirEntryHandle | FileEntryHandle)[]): DirEntryHandle => ({
  kind: 'directory',
  name,
  async *values() {
    yield* entries
  },
  getDirectoryHandle: async () => {
    throw new Error('not needed')
  },
  getFileHandle: async () => {
    throw new Error('not needed')
  },
})
const cand = (path: string, size = 1000, lastModified = 1_000): Candidate => ({ path, name: path.split('/').pop()!, size, lastModified, handle: file(path) })

describe('walking the folder', () => {
  it('finds photos in subfolders and skips other files, hidden folders and our own copy folders', async () => {
    const root = dir('Event', [
      file('IMG_1.JPG'),
      file('notes.txt'),
      file('clip.mp4'),
      file('._IMG_1.JPG'),
      dir('Day 1', [file('IMG_2.jpeg'), dir('Cam B', [file('IMG_3.png')])]),
      dir('.hidden', [file('IMG_4.jpg')]),
      dir('Selected - Priya - Wedding - 12 Feb', [file('IMG_5.jpg')]),
      dir('Guest photos - Wedding', [file('IMG_6.jpg')]),
    ])
    const found: string[] = []
    await walkImages(root, (path) => void found.push(path))
    expect(found.sort()).toEqual(['Day 1/Cam B/IMG_3.png', 'Day 1/IMG_2.jpeg', 'IMG_1.JPG'])
  })
})

describe('when a photo is ready to go up', () => {
  it('waits for two looks in a row to find it unchanged: a photo still being written is not taken', () => {
    const w = new LiveWatch()
    w.observe(cand('a.jpg', 500), 0)
    expect(w.waitingCount).toBe(0) // first sight
    w.observe(cand('a.jpg', 900), LIVE_SCAN_MS) // grew: still arriving
    expect(w.waitingCount).toBe(0)
    w.observe(cand('a.jpg', 900), LIVE_SCAN_MS * 2)
    expect(w.waitingCount).toBe(1)
  })

  it('does not take an empty file, or one touched again after it looked finished', () => {
    const w = new LiveWatch()
    w.observe(cand('empty.jpg', 0), 0)
    w.observe(cand('empty.jpg', 0), LIVE_SCAN_MS)
    expect(w.waitingCount).toBe(0)
    w.observe(cand('b.jpg'), 0)
    w.observe(cand('b.jpg'), LIVE_SCAN_MS)
    expect(w.waitingCount).toBe(1)
    w.observe(cand('b.jpg', 1000, 5_000), LIVE_SCAN_MS * 2) // saved again
    expect(w.waitingCount).toBe(0)
  })

  it('leaves alone what it was told to ignore', () => {
    const w = new LiveWatch()
    w.ignore('old.jpg')
    w.observe(cand('old.jpg'), 0)
    w.observe(cand('old.jpg'), LIVE_SCAN_MS)
    expect(w.waitingCount).toBe(0)
    expect(w.isIgnored('old.jpg')).toBe(true)
  })
})

describe('when a group goes up', () => {
  const ready = (w: LiveWatch, paths: string[], at: number) => {
    for (const p of paths) w.observe(cand(p), at - LIVE_SCAN_MS)
    for (const p of paths) w.observe(cand(p), at)
  }

  it('goes once the oldest has waited long enough, not before', () => {
    const w = new LiveWatch()
    ready(w, ['a.jpg'], 100_000)
    expect(w.due(100_000)).toBe(false)
    expect(w.due(100_000 + LIVE_BATCH_WAIT_MS - 1)).toBe(false)
    expect(w.due(100_000 + LIVE_BATCH_WAIT_MS)).toBe(true)
  })

  it('goes at once when enough are waiting, and never takes more than that', () => {
    const w = new LiveWatch()
    const names = Array.from({ length: LIVE_BATCH_MAX + 5 }, (_, i) => `p${String(i).padStart(3, '0')}.jpg`)
    ready(w, names, 100_000)
    expect(w.due(100_000)).toBe(true)
    const group = w.take()
    expect(group).toHaveLength(LIVE_BATCH_MAX)
    expect(w.waitingCount).toBe(5)
    expect(w.due(100_000)).toBe(false)
  })

  it('does not take the same photo twice, and forgets what went up', () => {
    const w = new LiveWatch()
    ready(w, ['a.jpg', 'b.jpg'], 100_000)
    const group = w.take()
    expect(group.map((c) => c.path).sort()).toEqual(['a.jpg', 'b.jpg'])
    // While they go up, another look at them finds nothing new to send.
    w.observe(cand('a.jpg'), 120_000)
    expect(w.waitingCount).toBe(0)
    w.sent(['a.jpg', 'b.jpg'])
    w.observe(cand('a.jpg'), 140_000)
    w.observe(cand('a.jpg'), 160_000)
    expect(w.waitingCount).toBe(0)
  })

  it('tries a photo that did not go up again, then gives it up', () => {
    const w = new LiveWatch()
    ready(w, ['a.jpg'], 100_000)
    let now = 100_000
    for (let i = 1; i < LIVE_TRIES; i++) {
      const group = w.take()
      expect(group).toHaveLength(1)
      w.failed(group, (now += LIVE_BATCH_WAIT_MS))
      expect(w.waitingCount).toBe(1)
    }
    w.failed(w.take(), now + 1)
    expect(w.waitingCount).toBe(0)
    expect(w.gaveUp).toBe(1)
    expect(w.isIgnored('a.jpg')).toBe(true)
  })
})

describe('photos that are in the event already', () => {
  const photos = [
    { originalName: 'IMG_1.JPG', relativePath: 'Day 1/IMG_1.JPG', originalSize: 1000 },
    { originalName: 'IMG_2.JPG', relativePath: null, originalSize: null },
  ]
  it('matches on name, place and size', () => {
    expect(isUploaded('Day 1/IMG_1.JPG', 1000, photos)).toBe(true)
    expect(isUploaded('day 1/img_1.jpg', 1000, photos)).toBe(true)
    expect(isUploaded('IMG_1.JPG', 1000, photos)).toBe(true) // picked from the folder of that day
  })
  it('does not match another place or size, or a photo the event does not have', () => {
    expect(isUploaded('Day 2/IMG_1.JPG', 1000, photos)).toBe(false)
    expect(isUploaded('Day 1/IMG_1.JPG', 999, photos)).toBe(false)
    expect(isUploaded('IMG_9.JPG', 1000, photos)).toBe(false)
  })
  it('matches a photo whose path and size the event never saved on its name alone', () => {
    expect(isUploaded('IMG_2.JPG', 123, photos)).toBe(true)
  })
})

describe('the message when the face finder stops', () => {
  it('names the reason in the engine’s own words', () => {
    const text = faceFinderNotice('Worker script failed to load')
    expect(text).toContain('(Worker script failed to load)')
    expect(text).toContain('Find guests')
  })
  it('says what to do when no guest has a readable selfie', () => {
    const text = faceFinderNotice('No guest has a clear registration photo')
    expect(text).toContain('no registered guest has a selfie')
    expect(text).toContain('retake a clear selfie')
    expect(text).toContain('press “Find guests”')
  })
  it('still makes sense with no reason at all', () => {
    expect(faceFinderNotice(undefined)).toBe('The face finder stopped, so guests were not looked for. Press “Find guests” on the People page.')
  })
})
