import { describe, expect, it } from 'vitest'
import { CACHE_DAYS, createFaceCache, memoryStore, type CachedPhoto } from './faceCache'

const DAY = 86_400_000
const photo = (original = false): CachedPhoto => ({ aspect: 1.5, original, faces: [{ box: [0.1, 0.2, 0.3, 0.4], px: 120, numbers: Float32Array.from([0.6, 0.8]) }] })

describe('what the Accurate engine has read, kept on this computer', () => {
  it('gives a photo’s faces back, and nothing for a photo never read', async () => {
    const cache = createFaceCache(memoryStore(), 'v1')
    expect(await cache.photo('P', 'a')).toBeNull()
    await cache.keepPhoto('P', 'a', photo())
    expect(await cache.photo('P', 'a')).toEqual(photo())
    // Another event's photo with the same id is another photo.
    expect(await cache.photo('Q', 'a')).toBeNull()
  })

  it('a reading of the stored copy is not good enough when the originals are being read', async () => {
    const cache = createFaceCache(memoryStore(), 'v1')
    await cache.keepPhoto('P', 'copy', photo(false))
    await cache.keepPhoto('P', 'orig', photo(true))
    expect(await cache.photo('P', 'copy', false)).not.toBeNull()
    expect(await cache.photo('P', 'copy', true)).toBeNull()
    expect(await cache.photo('P', 'orig', true)).not.toBeNull()
    expect(await cache.photo('P', 'orig', false)).not.toBeNull()
  })

  it('keeps a photo with no faces too, so it is not opened again', async () => {
    const cache = createFaceCache(memoryStore(), 'v1')
    await cache.keepPhoto('P', 'empty', { aspect: 1, original: false, faces: [] })
    expect(await cache.photo('P', 'empty')).toEqual({ aspect: 1, original: false, faces: [] })
  })

  it('keeps a registration photo by the key it is stored under', async () => {
    const cache = createFaceCache(memoryStore(), 'v1')
    await cache.keepSelfie('guests/ab12', Float32Array.from([1, 0]))
    expect(await cache.selfie('guests/ab12')).toEqual(Float32Array.from([1, 0]))
    // A new photo has a new key: it is read afresh.
    expect(await cache.selfie('guests/cd34')).toBeNull()
  })

  it('forgets a reading after a week, and the old ones are cleared out', async () => {
    let now = 1_000_000_000_000
    const store = memoryStore()
    const cache = createFaceCache(store, 'v1', () => now)
    await cache.keepPhoto('P', 'a', photo())
    now += (CACHE_DAYS - 1) * DAY
    expect(await cache.photo('P', 'a')).not.toBeNull()
    await cache.keepPhoto('P', 'b', photo())
    now += 2 * DAY
    expect(await cache.photo('P', 'a')).toBeNull()
    expect(await cache.photo('P', 'b')).not.toBeNull()
    // A fresh page sweeps what is too old away.
    const later = createFaceCache(store, 'v1', () => now)
    await later.photo('P', 'b')
    expect(store.size()).toBe(1)
  })

  it('ignores readings made with other settings', async () => {
    const store = memoryStore()
    await createFaceCache(store, 'v1').keepPhoto('P', 'a', photo())
    expect(await createFaceCache(store, 'v2').photo('P', 'a')).toBeNull()
    expect(await createFaceCache(store, 'v1').photo('P', 'a')).not.toBeNull()
  })

  it('works without a store (a browser that refuses one): everything is just read again', async () => {
    const cache = createFaceCache(null, 'v1')
    await cache.keepPhoto('P', 'a', photo())
    expect(await cache.photo('P', 'a')).toBeNull()
    expect(await cache.selfie('k')).toBeNull()
  })

  it('a store that fails never fails a read', async () => {
    const broken = { get: async () => Promise.reject(new Error('x')), put: async () => Promise.reject(new Error('x')), sweep: async () => Promise.reject(new Error('x')) }
    const cache = createFaceCache(broken, 'v1')
    await expect(cache.keepPhoto('P', 'a', photo())).resolves.toBeUndefined()
    expect(await cache.photo('P', 'a')).toBeNull()
  })
})
