import { beforeEach, describe, expect, it, vi } from 'vitest'
import { alignment } from './aura'
import { secondCheck } from './secondCheck'

const { get, post, auraNumbers } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), auraNumbers: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get, post } }))
vi.mock('./aura', async (original) => ({ ...(await original<typeof import('./aura')>()), loadAura: vi.fn(), auraNumbers }))
// A "picture" is just its address; it has one face in its middle.
vi.mock('./engine', () => ({
  fetchPicture: async (url: string) => url,
  findFaces: async (url: string) => oneFace(url),
  findSelfieFaces: async (url: string) => oneFace(url),
}))
function oneFace(url: string) {
  return { canvas: { width: 100, height: 100, url }, found: url.endsWith('selfie2') ? [] : [{ detection: { box: { x: 40, y: 40, width: 20, height: 20 } }, landmarks: { positions: [] } }] }
}

const photo = (id: string, doubtful: boolean, basis = 'face') => ({ photoId: id, url: id, doubtful, basis, box: [0.4, 0.4, 0.2, 0.2, 1.5] })
const SAME = new Float32Array([1, 0])
const OTHER = new Float32Array([0, 1])

beforeEach(() => {
  post.mockReset().mockResolvedValue({ added: 1 })
  auraNumbers.mockReset().mockImplementation(async (canvas: { url: string }) => (canvas.url === 'stranger' ? OTHER : SAME))
  get.mockReset().mockImplementation(async (path: string) =>
    path.endsWith('/people')
      ? { guests: [{ guestId: 'g1', doubtful: 3, selfieUnclear: false, selfieUrl: 'selfie' }] }
      : { photos: [photo('sure', false), photo('same', true), photo('stranger', true), photo('clothes', true, 'look')] },
  )
})

describe('the second check', () => {
  it('moves up only the photos it agrees with, matched by the face', async () => {
    expect(await secondCheck('p1')).toBe(1)
    expect(post).toHaveBeenCalledExactlyOnceWith('/face-recognition/p1/people/g1/second-check', { photoIds: ['same'] })
  })

  it('looks at sure photos that were not a close match, and holds back a stranger', async () => {
    get.mockImplementation(async (path: string) =>
      path.endsWith('/people')
        ? { guests: [{ guestId: 'g1', photos: 3, doubtful: 0, selfieUnclear: false, selfieUrl: 'selfie' }] }
        : { photos: [photo('close', false), { ...photo('far', false), check: true }, { ...photo('stranger', false), check: true }] },
    )
    await secondCheck('p1')
    expect(post).toHaveBeenCalledExactlyOnceWith('/face-recognition/p1/people/g1/second-check', { photoIds: ['far'], doubtIds: ['stranger'] })
  })

  it('does nothing when no photo is waiting', async () => {
    get.mockResolvedValue({ guests: [{ guestId: 'g1', doubtful: 0 }] })
    expect(await secondCheck('p1')).toBe(0)
    expect(auraNumbers).not.toHaveBeenCalled()
  })
})

describe('placing a face for the second model', () => {
  it('leaves a face that is already in place, and brings a doubled one back to size', () => {
    const at = (scale: number) => {
      const points = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }))
      const put = (from: number, to: number, [x, y]: number[]) => points.fill({ x: x * scale, y: y * scale }, from, to)
      put(36, 42, [38.2946, 51.6963])
      put(42, 48, [73.5318, 51.5014])
      put(30, 31, [56.0252, 71.7366])
      put(48, 49, [41.5493, 92.3655])
      put(54, 55, [70.7299, 92.2041])
      return alignment(points)
    }
    expect(at(1).map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([1, 0, 0, 1, 0, 0])
    expect(at(2)[0]).toBeCloseTo(0.5)
  })
})
