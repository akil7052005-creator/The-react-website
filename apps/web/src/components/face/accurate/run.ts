// One run of the Accurate engine: read the guests' registration photos, read each photo's faces, compare them with the
// guests right here in the browser, and send the server only the faces that are a guest's. The faces of everyone else
// never leave this tab. Faces nobody was found for are kept in memory (until the run ends) for a second look: what
// the guests' sure photos teach about how they look at this event finds the photos missed at first.

import { allocateAura, allocateGroups, FACE_AURA_AGAIN_MAX, FACE_AURA_AGAIN_MIN, FACE_AURA_GROUP, FACE_AURA_LOW_PX, FACE_AURA_SMALL_PX, faceReference, faceSimilarity, groupFaces, pickExamples, type AuraAllocation, type AuraFace, type FaceAccurate, type FaceAccurateResult, type FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../../lib/api'
import { OTHER_FACE_MAX, fetchPicture } from '../engine'
import { RETRY_WAITS_MS, peopleBase, sleep, worthRetrying } from '../reading'
import { faceCache, type CachedPhoto } from './faceCache'
import { addReadings } from './numbers'
import { facePairs } from './pairs'
import { MIDDLE_EDGE, PHOTO_OPTIONS, SAFE_EDGE, SELFIE_OPTIONS, type Detected, type DetectedFace } from './protocol'
import type { Pool } from './pool'

/** Faces held back for the second look: at most this many, so a huge event can't use up the browser's memory (each is 640 numbers). */
const MAX_KEPT_FACES = 40_000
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
  /** Faces the studio said are NOT this guest (filled in by the run; see FACE_AURA_NOT). */
  not?: Float32Array[]
}
interface HeldFace extends AuraFace {
  numbers: Float32Array
  box: [number, number, number, number]
  /** Too small to teach the second look (see FACE_AURA_SMALL_PX). */
  small: boolean
}
/** A face as read, ready to be compared. */
const held = (f: { box: [number, number, number, number]; px: number }, numbers: Float32Array): HeldFace => ({ numbers, box: f.box, low: f.px < FACE_AURA_LOW_PX, small: f.px < FACE_AURA_SMALL_PX })
interface Held {
  aspect: number
  faces: HeldFace[]
  /** What the server was last told about this photo. */
  sent: string
  /** Who each face was matched with, as last worked out. */
  alloc: AuraAllocation[]
}

/** A face of a guest the studio said "Yes, this is them" to: where it is in the photo, as the server lists it. */
export type TaughtFace = NonNullable<FacePeopleDto['taught']>[number]
/** A face of a guest the studio said "Not this person" to: where it is in the photo, as the server lists it. */
export type RejectedFace = NonNullable<FacePeopleDto['rejected']>[number]
/** The studio's faces as read: what each guest certainly looks like at this event. */
interface Confirmed {
  own: number
  numbers: Float32Array
}

export function createAccurateRun(guests: RunGuest[], taught: TaughtFace[] = [], rejected: RejectedFace[] = []) {
  return { guests, taught, rejected, confirmed: new Map<string, Confirmed[]>(), confirmedLooked: false, held: new Map<string, Held>(), missed: new Set<string>(), kept: 0, added: 0, maybe: 0, looks: 0 }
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

/**
 * A face's numbers. When `again` says the first reading could go either way, the face is read a second time as seen
 * in a mirror and the two readings are added (the large face systems do this): the same person comes out more alike,
 * a stranger does not.
 */
async function readFace(pool: Pool, input: Float32Array, again: (first: Float32Array) => boolean) {
  const first = await pool.embed(input)
  if (!again(first)) return first
  return addReadings(first, await pool.embed(input, true))
}

/** Whether a face's first reading is near enough to the limits, for some guest, that a second one can change the answer. */
function nearLimits(guests: RunGuest[]) {
  return (numbers: Float32Array) => {
    let top = -1
    for (const g of guests) top = Math.max(top, faceSimilarity(numbers, faceReference(g.selfies)))
    return top >= FACE_AURA_AGAIN_MIN && top < FACE_AURA_AGAIN_MAX
  }
}

/** A guest photo's one clear face (the largest, when the others are far behind): its numbers, or null. */
async function readSelfie(pool: Pool, path: string) {
  const faces = (await pool.detect(await fetchPicture(path), SELFIE_OPTIONS)).faces.sort((a, b) => area(b) - area(a))
  const [first, second] = faces
  if (!first || (second && area(second) > area(first) * OTHER_FACE_MAX)) return null
  // Always read both ways: it is one face, and every face of the event is compared with it.
  return readFace(pool, first.input, () => true)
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
  for (const edge of [PHOTO_OPTIONS.edge, MIDDLE_EDGE]) {
    try {
      return await pool.detect(picture, { ...PHOTO_OPTIONS, edge })
    } catch {
      // Try smaller.
    }
  }
  return pool.detect(picture, { ...PHOTO_OPTIONS, edge: SAFE_EDGE })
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
  const again = nearLimits(run.guests)
  const numbers = await Promise.all(found.faces.map((f: DetectedFace) => readFace(pool, f.input, again)))
  // Kept before the server is told, so a photo the server fails on is not read again either.
  void faceCache.keepPhoto(projectId, photoId, { aspect: found.aspect, original, faces: found.faces.map((f, i) => ({ box: f.box, px: f.px, numbers: numbers[i] })) })
  await match(projectId, run, photoId, found.aspect, found.faces.map((f, i) => held(f, numbers[i])))
}

/** A photo read before on this computer (null when it was not, or only from a smaller copy than the originals being read now). */
export const keptReading = (projectId: string, photoId: string, wantOriginal: boolean) => faceCache.photo(projectId, photoId, wantOriginal)

/** The same as readAndSend for a photo already read: nothing is opened or read, its faces are only compared. */
export const matchKept = (projectId: string, run: AccurateRun, photoId: string, kept: CachedPhoto) =>
  match(projectId, run, photoId, kept.aspect, kept.faces.map((f) => held(f, f.numbers)))

/** The face of `faces` at the place the studio confirmed (the nearest whose middle is inside that box), or null. */
function faceAt<T extends { box: number[] }>(faces: T[], box: number[]): T | null {
  const [x, y, w, h] = box
  let best: T | null = null
  let nearest = Infinity
  for (const f of faces) {
    const dx = Math.abs(f.box[0] + f.box[2] / 2 - (x + w / 2))
    const dy = Math.abs(f.box[1] + f.box[3] / 2 - (y + h / 2))
    if (dx < w / 2 && dy < h / 2 && dx + dy < nearest) {
      nearest = dx + dy
      best = f
    }
  }
  return best
}

/**
 * Finds again, among the faces read, the faces the studio said "Yes" to (they teach what the guest looks like) and the
 * faces it said "Not this person" to (they teach whom the guest is not): a photo read in this run, or read before on this
 * computer (kept for a week). A photo that is neither is left out (Look again reads every photo, so none is missed there).
 */
async function readConfirmed(projectId: string, run: AccurateRun) {
  if (run.confirmedLooked) return
  run.confirmedLooked = true
  const byGuest = new Map(run.guests.map((g) => [g.id, g]))
  const byPhoto = new Map<string, { face: TaughtFace; no: boolean }[]>()
  const ask = (list: TaughtFace[], no: boolean) => {
    for (const t of list) if (byGuest.has(t.guestId)) byPhoto.set(t.photoId, [...(byPhoto.get(t.photoId) ?? []), { face: t, no }])
  }
  ask(run.taught, false)
  ask(run.rejected, true)
  await inParallel([...byPhoto], 8, async ([photoId, list]) => {
    const faces: { box: number[]; numbers: Float32Array }[] | undefined = run.held.get(photoId)?.faces ?? (await faceCache.photo(projectId, photoId))?.faces
    if (!faces?.length) return
    for (const { face: t, no } of list) {
      const face = faceAt(faces, t.box)
      const guest = byGuest.get(t.guestId)
      if (!face || !guest) continue
      if (no) {
        guest.not = [...(guest.not ?? []), face.numbers]
        continue
      }
      const own = faceSimilarity(face.numbers, faceReference(guest.selfies))
      run.confirmed.set(t.guestId, [...(run.confirmed.get(t.guestId) ?? []), { own, numbers: face.numbers }])
    }
  })
}

/**
 * Photos read earlier on this computer (an earlier upload, or an earlier run) join the second look, so what is found
 * does not depend on the order the photos were uploaded in. Nothing is downloaded or read again. One the server still
 * lists as `unread` (a guest registered since) is compared and sent now; the others are only held, and sent again only
 * if the second look finds something new in them.
 */
export async function includeRead(projectId: string, run: AccurateRun, photoIds: string[], unread: Set<string>, stopped?: () => boolean) {
  await inParallel(
    photoIds.filter((id) => !run.held.has(id)),
    4,
    async (photoId) => {
      const kept = await faceCache.photo(projectId, photoId)
      if (!kept) return
      // One the server can't be told about now stays unread, and Find guests tries it again.
      if (unread.has(photoId)) return void (await matchKept(projectId, run, photoId, kept).catch(() => undefined))
      if (!kept.faces.length || run.kept + kept.faces.length > MAX_KEPT_FACES) return
      const faces = kept.faces.map((f) => held(f, f.numbers))
      const alloc = allocateAura(faces, run.guests)
      run.held.set(photoId, { aspect: kept.aspect, faces, sent: signature(alloc), alloc })
      run.kept += faces.length
    },
    stopped,
  )
}

/**
 * What each guest's found faces, and the faces the studio confirmed, teach: true when any guest's examples changed since
 * the last look. A found face teaches when it is like enough to the registration photo (pickExamples), sure or not;
 * one that is nearly as alike to another guest never does.
 */
function learnExamples(run: AccurateRun) {
  const certain = new Set<Float32Array>([...run.confirmed.values()].flatMap((list) => list.map((c) => c.numbers)))
  const found = new Map<string, { own: number; numbers: Float32Array; confirmed?: boolean }[]>()
  for (const h of run.held.values()) {
    for (const a of h.alloc) {
      const { numbers, small } = h.faces[a.face]
      if (!a.tie && !small && !certain.has(numbers)) found.set(a.guest, [...(found.get(a.guest) ?? []), { own: a.own, numbers }])
    }
  }
  let changed = false
  for (const g of run.guests) {
    const studio = (run.confirmed.get(g.id) ?? []).map((c) => ({ ...c, confirmed: true }))
    const next = pickExamples([...(found.get(g.id) ?? []), ...studio]).map((f) => f.numbers)
    if (next.length !== g.more.length || next.some((n, i) => n !== g.more[i])) {
      g.more = next
      changed = true
    }
  }
  return changed
}

/** Tells the server about the photos that now come out differently from what it was last told. */
async function sendChanged(projectId: string, run: AccurateRun, onProgress?: (done: number, total: number) => void, stopped?: () => boolean) {
  const todo = [...run.held].filter(([, h]) => signature(h.alloc) !== h.sent)
  let done = 0
  await inParallel(
    todo,
    SENDS_AT_ONCE,
    async ([photoId, h]) => {
      onProgress?.(done++, todo.length)
      await send(projectId, run, photoId, h.aspect, h.faces, h.alloc).then(
        () => {
          h.sent = signature(h.alloc)
          run.missed.delete(photoId)
        },
        () => run.missed.add(photoId),
      )
    },
    stopped,
  )
  return todo.length
}

/** Every pair of the faces that is alike, worked out in the engine's workers when there are any (rows cut so each part is as much work). */
async function alikePairs(pool: Pool | undefined, all: Float32Array, size: number) {
  const count = all.length / size
  if (!pool) return facePairs(all, size, 0, count, FACE_AURA_GROUP)
  const parts = pool.size * 2
  const cut = (k: number) => (k >= parts ? count : Math.round(count * (1 - Math.sqrt(1 - k / parts))))
  const found = await Promise.all(Array.from({ length: parts }, (_, k) => pool.pairs(all, size, cut(k), cut(k + 1), FACE_AURA_GROUP)))
  return found.flat()
}

/**
 * The last step: the faces held are grouped by which are one person, each group is named by its faces most like a
 * guest's registration photo, and its other faces go with them (see faceGroups.ts). It only adds and makes sure: what
 * a face was already found to be is never taken away, and a guest stays once in a photo.
 */
async function groupLook(projectId: string, run: AccurateRun, pool: Pool | undefined, onProgress?: (done: number, total: number) => void, stopped?: () => boolean) {
  const faces: HeldFace[] = []
  const where: { held: Held; face: number }[] = []
  const photo: number[] = []
  let n = 0
  for (const held of run.held.values()) {
    held.faces.forEach((f, face) => {
      faces.push(f)
      where.push({ held, face })
      photo.push(n)
    })
    n++
  }
  if (faces.length < 2 || stopped?.()) return
  const size = faces[0].numbers.length
  const all = new Float32Array(faces.length * size)
  faces.forEach((f, i) => all.set(f.numbers, i * size))
  const groups = groupFaces(all, size, photo, await alikePairs(pool, all, size))
  for (const found of allocateGroups(faces, groups, run.guests).sort((a, b) => b.sim - a.sim)) {
    const { held, face } = where[found.face]
    const mine = held.alloc.find((a) => a.face === face)
    if (mine) {
      if (mine.guest === found.guest && mine.doubtful && !found.doubtful) Object.assign(mine, { doubtful: false, sim: Math.max(mine.sim, found.sim) })
    } else if (!held.alloc.some((a) => a.guest === found.guest)) {
      held.alloc.push({ ...found, face })
    }
  }
  await sendChanged(projectId, run, onProgress, stopped)
}

/**
 * The second look, all in the browser: with what the guests' sure photos teach, every photo held is compared again, and
 * the server is told only about the photos that came out differently. Repeated while it keeps learning.
 * A photo the server could not be told about is listed in `run.missed` and tried again in the next round.
 */
export async function lookAgain(projectId: string, run: AccurateRun, onProgress?: (done: number, total: number) => void, stopped?: () => boolean, pool?: Pool) {
  await readConfirmed(projectId, run)
  for (let look = 0; look < MAX_LOOKS && !stopped?.(); look++) {
    if (!learnExamples(run) && !run.missed.size) break
    run.looks++
    for (const h of run.held.values()) h.alloc = allocateAura(h.faces, run.guests)
    const changed = await sendChanged(projectId, run, onProgress, stopped)
    if (!changed && !run.missed.size) break
  }
  // Grouping only adds to what was found; a failure in it (a worker gone) leaves the rest as it is.
  await groupLook(projectId, run, pool, onProgress, stopped).catch(() => undefined)
}
