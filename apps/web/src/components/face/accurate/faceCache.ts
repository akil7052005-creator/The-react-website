// What the Accurate engine has already read, kept on THIS computer so the same photo is never read twice: the faces
// of a photo (where each is and its numbers, see numbers.ts) and the numbers of a guest's registration photo. Reading a face is
// the slow part (about a quarter of a second per face), so Look again, Find guests for a guest who registered later,
// and a run that was stopped all go straight to comparing.
//
// It is only ever on this computer's browser storage: nothing here is sent anywhere, and it is not the photo, only
// numbers. It is thrown away after CACHE_DAYS, and ignored when the engine's settings change (see `version`).

import { PHOTO_OPTIONS, SELFIE_OPTIONS } from './protocol'

/** A kept reading is forgotten after this many days. */
export const CACHE_DAYS = 7
const DAY_MS = 86_400_000

export interface CachedFace {
  /** [x, y, width, height] as shares of the photo. */
  box: [number, number, number, number]
  /** The narrower side of the face, in pixels of the picture it was read from. */
  px: number
  numbers: Float32Array
}
export interface CachedPhoto {
  aspect: number
  faces: CachedFace[]
  /** Read from the original (not the smaller stored copy). */
  original: boolean
}

interface Entry {
  v: string
  at: number
  data: CachedPhoto | Float32Array
}

/** Where readings are kept: the browser's IndexedDB, or a plain map in tests. */
export interface Store {
  get(key: string): Promise<Entry | undefined>
  put(key: string, entry: Entry): Promise<void>
  /** Removes everything kept before `time`. */
  sweep(time: number): Promise<void>
}

export function memoryStore(): Store & { size(): number } {
  const map = new Map<string, Entry>()
  return {
    get: async (key) => map.get(key),
    put: async (key, entry) => void map.set(key, entry),
    sweep: async (time) => void [...map].forEach(([key, e]) => e.at < time && map.delete(key)),
    size: () => map.size,
  }
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** The browser's own store, or null where there is none (a private window that refuses it). */
export function browserStore(): Store | null {
  if (typeof indexedDB === 'undefined') return null
  let opened: Promise<IDBDatabase> | null = null
  // Opened the first time it is needed, not when the page loads.
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('wedmanage-face-cache', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('readings').createIndex('at', 'at')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    }))
  const store = async (mode: IDBTransactionMode) => (await open()).transaction('readings', mode).objectStore('readings')
  return {
    get: async (key) => (await done((await store('readonly')).get(key))) as Entry | undefined,
    put: async (key, entry) => void (await done((await store('readwrite')).put(entry, key))),
    sweep: async (time) => {
      const old = (await store('readwrite')).index('at').openCursor(IDBKeyRange.upperBound(time, true))
      await new Promise<void>((resolve, reject) => {
        old.onsuccess = () => {
          const cursor = old.result
          if (!cursor) return resolve()
          cursor.delete()
          cursor.continue()
        }
        old.onerror = () => reject(old.error)
      })
    },
  }
}

export function createFaceCache(store: Store | null, version: string, now: () => number = Date.now) {
  let swept = false
  const read = async (key: string) => {
    if (!store) return undefined
    try {
      if (!swept) {
        swept = true
        await store.sweep(now() - CACHE_DAYS * DAY_MS)
      }
      const entry = await store.get(key)
      return entry && entry.v === version && now() - entry.at < CACHE_DAYS * DAY_MS ? entry.data : undefined
    } catch {
      return undefined
    }
  }
  const keep = async (key: string, data: Entry['data']) => {
    try {
      await store?.put(key, { v: version, at: now(), data })
    } catch {
      // Full, or refused: the photo is simply read again next time.
    }
  }
  return {
    /** A photo's kept faces. `wantOriginal`: the studio is reading originals now, so a reading of the stored copy is not good enough. */
    async photo(project: string, photoId: string, wantOriginal = false): Promise<CachedPhoto | null> {
      const data = (await read(`p:${project}:${photoId}`)) as CachedPhoto | undefined
      return data && (data.original || !wantOriginal) ? data : null
    },
    keepPhoto: (project: string, photoId: string, data: CachedPhoto) => keep(`p:${project}:${photoId}`, data),
    /** The numbers of one registration photo, by the key it is stored under (it changes when the guest takes a new one). */
    async selfie(key: string): Promise<Float32Array | null> {
      return ((await read(`s:${key}`)) as Float32Array | undefined) ?? null
    },
    keepSelfie: (key: string, numbers: Float32Array) => keep(`s:${key}`, numbers),
  }
}

/** Anything that changes what a reading is (the models, the sizes it is read at) starts a fresh cache. */
export const READING_VERSION = `3|${JSON.stringify(PHOTO_OPTIONS)}|${JSON.stringify(SELFIE_OPTIONS)}`

export const faceCache = createFaceCache(browserStore(), READING_VERSION)
