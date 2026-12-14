// One run of the Accurate engine: read the guests' registration photos, read each photo's faces, compare them with the
// guests right here in the browser, and send the server only the faces that are a guest's. The faces of everyone else
// never leave this tab. Faces nobody was found for are kept in memory (until the run ends) for a second look: what
// the guests' sure photos teach about how they look at this event finds the photos missed at first.

import { allocateAura, FACE_AURA_LOW_PX, pickExamples, type AuraAllocation, type AuraFace, type FaceAccurate, type FaceAccurateResult, type FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../../lib/api'
import { OTHER_FACE_MAX, fetchPicture } from '../engine'
import { RETRY_WAITS_MS, peopleBase, sleep, worthRetrying } from '../reading'
import { faceCache, type CachedPhoto } from './faceCache'
import { PHOTO_OPTIONS, SAFE_EDGE, SELFIE_OPTIONS, type Detected, type DetectedFace } from './protocol'
import type { Pool } from './pool'

/** Faces held back for the second look: at most this many, so a huge event can't use up the browser's memory (each is 512 numbers). */
const MAX_KEPT_FACES = 20_000
/** The second look is repeated while it keeps learning, up to this many times. */
const MAX_LOOKS = 3
/** Photos sent to the server at the same time. */
const SENDS_AT_ONCE = 3

export interface RunGuest {
  id: string
  /** One per registration photo. */
  selfies: Float32Array[]
  /** The guest's faces found at this event that teach what they look like here. */
  more: Float32Array[]
}
interface HeldFace extends AuraFace {
  numbers: Float32Array
  box: [number, number, number, number]
}
interface Held {
  aspect: number
  faces: HeldFace[]
  /** What the server was last told about this photo. */
  sent: string
  /** Who each face was matched with, as last worked out. */
  alloc: AuraAllocation[]
}

export function createAccurateRun(guests: RunGuest[]) {
  return { guests, held: new Map<string, Held>(), missed: new Set<string>(), kept: 0, added: 0, maybe: 0, looks: 0 }
}
export type AccurateRun = ReturnType<typeof createAccurateRun>

/** Runs `job` for each item, at most `limit` at a time, and stops taking new items once `stopped()`. */
export async function inParallel<T>(items: T[], limit: number, job: (item: T, i: number) => Promise<void>, stopped?: () => boolean) {
  let next = 0
  const worker = async () => {
    while (next < items.length && !stopped?.()) {
      const i = next++
      await job(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
}

const area = (f: { box: number[] }) => f.box[2] * f.box[3]

/** A guest photo's one clear face (the largest, when the others are far behind): its numbers, or null. */
async function readSelfie(pool: Pool, path: string) {
  const faces = (await pool.detect(await fetchPicture(path), SELFIE_OPTIONS)).faces.sort((a, b) => area(b) - area(a))
  const [first, second] = faces
  if (!first || (second && area(second) > area(first) * OTHER_FACE_MAX)) return null
  return pool.embed(first.input)
}

/** The guests whose registration photos could be read. `failed`: guests with no clear photo. */
export async function readGuests(pool: Pool, selfies: FacePeopleDto['selfies'], onProgress?: (done: number, total: number) => void, stopped?: () => boolean) {
  const guests: RunGuest[] = []
  let failed = 0
  let done = 0
  await inParallel(
    selfies,
    pool.size,
    async (s) => {
      const seen: Float32Array[] = []
      for (const [url, key] of [[s.url, s.key], [s.url2, s.key2]] as const) {
        if (!url) continue
        try {
          // A photo read before (it has the same key until the guest takes a new one) is not read again.
          const kept = key ? await faceCache.selfie(key) : null
          const numbers = kept ?? (await readSelfie(pool, url))
          if (numbers) {
            seen.push(numbers)
            if (!kept && key) void faceCache.keepSelfie(key, numbers)
          }
        } catch {
          // Counted below when neither photo could be read.
        }
      }
      if (seen.length) guests.push({ id: s.guestId, selfies: seen, more: [] })
      else failed++
      onProgress?.(++done, selfies.length)
    },
    stopped,
  )
  return { guests, failed }
}

const signature = (alloc: AuraAllocation[]) =>
  alloc
    .map((a) => `${a.guest}:${a.face}:${a.doubtful ? 'd' : 's'}`)
    .sort()
    .join('|')

const clamp = (n: number) => Math.min(1, Math.max(-1, n))

async function send(projectId: string, run: AccurateRun, photoId: string, aspect: number, faces: HeldFace[], alloc: AuraAllocation[]) {
  const body: FaceAccurate = {
    photoId,
    aspect,
    guests: run.guests.map((g) => g.id),
    faces: faces.length,
    matches: alloc.map((a) => ({ guestId: a.guest, box: faces[a.face].box, similarity: clamp(a.sim), doubtful: a.doubtful })),
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await api.post<FaceAccurateResult>(`${peopleBase(projectId)}/accurate`, body)
      run.added += r.added
      run.maybe += r.maybe
      return
    } catch (e) {
      if (attempt >= RETRY_WAITS_MS.length || !worthRetrying(e)) throw e
      await sleep(RETRY_WAITS_MS[attempt])
    }
  }
}

/** Finds a photo's faces; a computer that can't take the big picture reads it smaller. */
async function findFaces(pool: Pool, picture: Blob): Promise<Detected> {
  try {
    return await pool.detect(picture, PHOTO_OPTIONS)
  } catch {
    return pool.detect(picture, { ...PHOTO_OPTIONS, edge: SAFE_EDGE })
  }
}

/** Works out which guests a photo's faces are, tells the server, and keeps the faces for the second look. */
async function match(projectId: string, run: AccurateRun, photoId: string, aspect: number, faces: HeldFace[]) {
  const alloc = allocateAura(faces, run.guests)
  await send(projectId, run, photoId, aspect, faces, alloc)
  run.kept -= run.held.get(photoId)?.faces.length ?? 0
  if (faces.length && run.kept + faces.length <= MAX_KEPT_FACES) {
    run.held.set(photoId, { aspect, faces, sent: signature(alloc), alloc })
    run.kept += faces.length
  } else {
    run.held.delete(photoId)
  }
}

/**
 * Reads one photo's faces, keeps them on this computer, works out which guests they are and tells the server.
 * `original`: the picture is the original, not the smaller stored copy.
 */
export async function readAndSend(projectId: string, pool: Pool, run: AccurateRun, photoId: string, picture: Blob, original = false) {
  const found = await findFaces(pool, picture)
  const numbers = await Promise.all(found.faces.map((f: DetectedFace) => pool.embed(f.input)))
  // Kept before the server is told, so a photo the server fails on is not read again either.
  void faceCache.keepPhoto(projectId, photoId, { aspect: found.aspect, original, faces: found.faces.map((f, i) => ({ box: f.box, px: f.px, numbers: numbers[i] })) })
  await match(projectId, run, photoId, found.aspect, found.faces.map((f, i) => ({ numbers: numbers[i], box: f.box, low: f.px < FACE_AURA_LOW_PX })))
}

/** A photo read before on this computer (null when it was not, or only from a smaller copy than the originals being read now). */
export const keptReading = (projectId: string, photoId: string, wantOriginal: boolean) => faceCache.photo(projectId, photoId, wantOriginal)

/** The same as readAndSend for a photo already read: nothing is opened or read, its faces are only compared. */
export const matchKept = (projectId: string, run: AccurateRun, photoId: string, kept: CachedPhoto) =>
  match(projectId, run, photoId, kept.aspect, kept.faces.map((f) => ({ numbers: f.numbers, box: f.box, low: f.px < FACE_AURA_LOW_PX })))

/** What each guest's sure faces teach: true when any guest's examples changed since the last look. */
function learnExamples(run: AccurateRun) {
  const found = new Map<string, { own: number; numbers: Float32Array }[]>()
  for (const h of run.held.values()) {
    for (const a of h.alloc) if (!a.doubtful) found.set(a.guest, [...(found.get(a.guest) ?? []), { own: a.own, numbers: h.faces[a.face].numbers }])
  }
  let changed = false
  for (const g of run.guests) {
    const next = pickExamples(found.get(g.id) ?? []).map((f) => f.numbers)
    if (next.length !== g.more.length || next.some((n, i) => n !== g.more[i])) {
      g.more = next
      changed = true
    }
  }
  return changed
}

/**
 * The second look, all in the browser: with what the guests' sure photos teach, every photo held is compared again, and
 * the server is told only about the photos that came out differently. Repeated while it keeps learning.
 * A photo the server could not be told about is listed in `run.missed` and tried again in the next round.
 */
export async function lookAgain(projectId: string, run: AccurateRun, onProgress?: (done: number, total: number) => void, stopped?: () => boolean) {
  for (let look = 0; look < MAX_LOOKS && !stopped?.(); look++) {
    if (!learnExamples(run) && !run.missed.size) break
    run.looks++
    const todo: [string, Held, AuraAllocation[]][] = []
    for (const [photoId, h] of run.held) {
      const alloc = allocateAura(h.faces, run.guests)
      h.alloc = alloc
      if (signature(alloc) !== h.sent) todo.push([photoId, h, alloc])
    }
    let done = 0
    await inParallel(
      todo,
      SENDS_AT_ONCE,
      async ([photoId, h, alloc]) => {
        onProgress?.(done++, todo.length)
        await send(projectId, run, photoId, h.aspect, h.faces, alloc).then(
          () => {
            h.sent = signature(alloc)
            run.missed.delete(photoId)
          },
          () => run.missed.add(photoId),
        )
      },
      stopped,
    )
    if (!todo.length && !run.missed.size) break
  }
}
