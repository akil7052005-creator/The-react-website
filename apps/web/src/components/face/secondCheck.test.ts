import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accurateWorkerCount, alignment, auraWorkerCount, takeTurns } from './aura'
import { createSecondCheckSession, secondCheck } from './secondCheck'

const { get, post, auraNumbers, loadAura, closeAura } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), auraNumbers: vi.fn(), loadAura: vi.fn(), closeAura: vi.fn() }))
vi.mock('../../lib/api', () => ({ api: { get, post } }))
vi.mock('./aura', async (original) => ({ ...(await original<typeof import('./aura')>()), loadAura, closeAura, auraNumbers }))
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
  loadAura.mockReset().mockResolvedValue(1)
  closeAura.mockReset()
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

  it('reads as many photos at once as the model allows, then lets the model go', async () => {
    loadAura.mockResolvedValue(3)
    const waiting = Array.from({ length: 7 }, (_, i) => photo(`p${i}`, true))
    get.mockImplementation(async (path: string) =>
      path.endsWith('/people') ? { guests: [{ guestId: 'g1', doubtful: 7, selfieUnclear: false, selfieUrl: 'selfie' }] } : { photos: waiting },
    )
    let now = 0
    let most = 0
    auraNumbers.mockImplementation(async () => {
      most = Math.max(most, ++now)
      await new Promise((r) => setTimeout(r, 5))
      now--
      return SAME
    })
    await secondCheck('p1')
    expect(most).toBe(3)
    expect((post.mock.calls[0][1] as { photoIds: string[] }).photoIds.sort()).toEqual(waiting.map((p) => p.photoId))
    expect(closeAura).toHaveBeenCalledOnce()
  })

  describe('a run of checks (an upload repeats the check)', () => {
    it('keeps the model loaded between checks, works nothing out twice, and lets the model go at the end', async () => {
      const session = createSecondCheckSession()
      expect(await secondCheck('p1', undefined, undefined, session)).toBe(1)
      const worked = auraNumbers.mock.calls.length
      expect(worked).toBeGreaterThan(0)
      // The same photos are still waiting (nothing was moved on the server in this test): the second check reuses what was worked out.
      expect(await secondCheck('p1', undefined, undefined, session)).toBe(1)
      expect(auraNumbers).toHaveBeenCalledTimes(worked)
      expect(loadAura).toHaveBeenCalledOnce()
      expect(closeAura).not.toHaveBeenCalled()
      // The answer is the same as the first time.
      expect(post).toHaveBeenLastCalledWith('/face-recognition/p1/people/g1/second-check', { photoIds: ['same'] })
      session.close()
      session.close()
      expect(closeAura).toHaveBeenCalledOnce()
    })

    it('works out a photo again when the picture or the face changed', async () => {
      const session = createSecondCheckSession()
      await secondCheck('p1', undefined, undefined, session)
      const worked = auraNumbers.mock.calls.length
      get.mockImplementation(async (path: string) =>
        path.endsWith('/people')
          ? { guests: [{ guestId: 'g1', doubtful: 3, selfieUnclear: false, selfieUrl: 'selfie' }] }
          : { photos: [photo('sure', false), { ...photo('same', true), box: [0.3, 0.3, 0.4, 0.4, 1.5] }, photo('stranger', true), photo('new', true)] },
      )
      await secondCheck('p1', undefined, undefined, session)
      // 'same' (a new face box) and 'new' are worked out; the rest is reused.
      expect(auraNumbers.mock.calls.length - worked).toBe(2)
    })

    it('tries a photo again in the next check when it failed the first time', async () => {
      const session = createSecondCheckSession()
      let failed = false
      auraNumbers.mockImplementation(async (canvas: { url: string }) => {
        if (canvas.url === 'same' && !failed) {
          failed = true
          throw new Error('busy')
        }
        return canvas.url === 'stranger' ? OTHER : SAME
      })
      expect(await secondCheck('p1', undefined, undefined, session)).toBe(0)
      expect(post).not.toHaveBeenCalled()
      expect(await secondCheck('p1', undefined, undefined, session)).toBe(1)
      expect(post).toHaveBeenLastCalledWith('/face-recognition/p1/people/g1/second-check', { photoIds: ['same'] })
    })
  })

  it('lets the model go when saving fails', async () => {
    post.mockRejectedValue(new Error('offline'))
    await expect(secondCheck('p1')).rejects.toThrow('offline')
    expect(closeAura).toHaveBeenCalledOnce()
  })

  it('does nothing when no photo is waiting', async () => {
    get.mockResolvedValue({ guests: [{ guestId: 'g1', doubtful: 0 }] })
    expect(await secondCheck('p1')).toBe(0)
    expect(auraNumbers).not.toHaveBeenCalled()
  })
})

describe('reading several faces at once', () => {
  it('gives each reader one face at a time and loses none', async () => {
    const busy = [false, false]
    const read = takeTurns(
      busy.map((_, i) => async (input: Float32Array) => {
        expect(busy[i]).toBe(false)
        busy[i] = true
        await new Promise((r) => setTimeout(r, 2))
        busy[i] = false
        return input
      }),
    )
    const faces = Array.from({ length: 5 }, (_, n) => new Float32Array([n]))
    expect((await Promise.all(faces.map(read))).map((f) => f[0])).toEqual([0, 1, 2, 3, 4])
  })

  it('goes on after a face that fails', async () => {
    const read = takeTurns([async (input: Float32Array) => (input[0] ? input : Promise.reject(new Error('bad face')))])
    const [first, second] = [read(new Float32Array([0])), read(new Float32Array([1]))]
    await expect(first).rejects.toThrow('bad face')
    expect((await second)[0]).toBe(1)
  })

  it('asks for fewer readers on a phone or a small computer', () => {
    expect(auraWorkerCount(false, 8, 8)).toBe(3)
    expect(auraWorkerCount(false, 4, 8)).toBe(2)
    expect(auraWorkerCount(false, 8, 4)).toBe(2)
    expect(auraWorkerCount(false, 2, 8)).toBe(1)
    expect(auraWorkerCount(true, 8, 8)).toBe(1)
    // The Accurate engine takes a fourth worker where there is room for it, and is otherwise the same.
    expect(accurateWorkerCount(false, 8, 8)).toBe(4)
    expect(accurateWorkerCount(false, 16, 8)).toBe(4)
    expect(accurateWorkerCount(false, 8, 4)).toBe(2)
    expect(accurateWorkerCount(false, 4, 8)).toBe(2)
    expect(accurateWorkerCount(false, 2, 8)).toBe(1)
    expect(accurateWorkerCount(true, 8, 8)).toBe(1)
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
