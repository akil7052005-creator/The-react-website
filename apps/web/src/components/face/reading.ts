// What the People page and the photo upload both do: read the guests' registration photos, read a photo's
// faces and send them to be compared. Faces that belong to no registered guest are dropped by the server.
//
// While a run goes on, the faces the server did NOT take as a guest's are kept in this tab (only until the
// run ends; they are never saved). The guests' sure photos teach the server what each guest looks like at
// this event, so at the end those faces are sent once more: a photo missed early on can then be found.

import type { FacePeopleDto, FacePeopleScanResult } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { loadFaceEngine, readFaces, readSelfie } from './engine'
import { createSecondCheckSession, secondCheck } from './secondCheck'

export const peopleBase = (projectId: string) => `/face-recognition/${projectId}/people`

/** Faces held back for the second look: at most this many, so a huge event can't use up the browser's memory. */
const MAX_KEPT_FACES = 50_000
/** Photos of the second look sent at the same time: the wait is mostly the internet, not the server. */
const SENDS_AT_ONCE = 3
/** The second look is repeated while it keeps learning, up to this many times. */
const MAX_LOOKS = 3
/** An upload repeats "second look, then the second face check" while the check keeps adding photos (the guests then have more to be told by): at most this many times. */
const MAX_PASSES = 3
/** Waits (ms) before each retry of a photo that failed in the second look: a busy server or a dropped connection usually recovers. */
export const RETRY_WAITS_MS = [1500, 4000]

type ReadFace = Awaited<ReturnType<typeof readFaces>>['faces'][number]
type SentFace = Pick<ReadFace, 'box' | 'descriptor'> & { low?: true; look?: string }

/** One run of reading photos: what is held for the second look, and what the server made of the photos. `missed`: photos the second look could not send even after retrying. */
export function createRun(again = false) {
  return { left: new Map<string, { aspect: number; faces: SentFace[] }>(), missed: new Set<string>(), kept: 0, learned: 0, added: 0, byLook: 0, again }
}
export type Run = ReturnType<typeof createRun>

/** Holds back the faces the server did not take as a guest's, and counts what it found. */
function remember(run: Run, photoId: string, aspect: number, faces: SentFace[], result: FacePeopleScanResult) {
  run.learned += result.learned
  run.added += result.added
  run.byLook += result.byLook ?? 0
  run.kept -= run.left.get(photoId)?.faces.length ?? 0
  const rest = faces.filter((_, i) => !result.taken.includes(i))
  if (rest.length && run.kept + rest.length <= MAX_KEPT_FACES) {
    run.left.set(photoId, { aspect, faces: rest })
    run.kept += rest.length
  } else {
    run.left.delete(photoId)
  }
}

async function send(projectId: string, photoId: string, aspect: number, faces: SentFace[], run?: Run) {
  // Look again (the second step) says so, so the server compares with more of each guest's photos and by what they wear.
  const result = await api.post<FacePeopleScanResult>(`${peopleBase(projectId)}/photo`, { photoId, aspect, faces, ...(run?.again ? { again: true } : {}) })
  if (run) remember(run, photoId, aspect, faces, result)
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** A request that would fail the same way again (the photo is gone, the data is refused) is not repeated. */
export const worthRetrying = (e: unknown) => {
  const status = (e as { status?: number } | null)?.status
  return status === undefined || status === 0 || status === 429 || status >= 500
}

async function sendWithRetry(projectId: string, photoId: string, aspect: number, faces: SentFace[], run: Run, waits: number[]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send(projectId, photoId, aspect, faces, run)
    } catch (e) {
      if (attempt >= waits.length || !worthRetrying(e)) throw e
      await sleep(waits[attempt])
    }
  }
}

/**
 * The second look: the faces held back are sent again, as long as the guests' found photos have taught
 * the server something new. A photo that fails is skipped (its guests are still found by the first look).
 * `always`: the first round is made even when this run learned nothing (the guests may have been learned from
 * earlier uploads of the same event).
 * A photo that fails is tried again a couple of times (a busy server, a dropped connection); one that still
 * fails is listed in `run.missed`, and, when nothing new was learned, is the only one sent again next round.
 * `keep`: the held faces are not let go at the end, because another look will follow (an upload does the second
 * look again after the second face check). Returns true when it stopped while still learning (the last round
 * learned something, but the limit of rounds was reached), so another look would still find more.
 */
export async function lookAgain(projectId: string, run: Run, onProgress?: (done: number, total: number) => void, stopped?: () => boolean, always = false, waits = RETRY_WAITS_MS, keep = false) {
  let known = always ? -1 : 0
  for (let look = 0; look < MAX_LOOKS && run.left.size && (run.learned !== known || run.missed.size); look++) {
    // Nothing new was learned since the last round: only the photos that failed are sent again.
    const onlyMissed = run.learned === known
    known = run.learned
    const photos = [...run.left.entries()].filter(([photoId]) => !onlyMissed || run.missed.has(photoId))
    let next = 0
    let halted = false
    const sendSome = async () => {
      while (next < photos.length && !(halted ||= Boolean(stopped?.()))) {
        const i = next++
        const [photoId, p] = photos[i]
        onProgress?.(i, photos.length)
        await sendWithRetry(projectId, photoId, p.aspect, p.faces, run, waits).then(
          () => run.missed.delete(photoId),
          () => run.missed.add(photoId),
        )
      }
    }
    await Promise.all(Array.from({ length: SENDS_AT_ONCE }, sendSome))
    if (halted) return false
  }
  const stillLearning = run.left.size > 0 && run.learned !== known
  if (!keep) {
    run.left.clear()
    run.kept = 0
  }
  return stillLearning
}

/** Reads the guest photos not read yet. Returns how many failed. */
export async function readNewSelfies(projectId: string, selfies: FacePeopleDto['selfies'], onProgress?: (done: number, total: number) => void) {
  let failed = 0
  for (const [i, s] of selfies.entries()) {
    onProgress?.(i, selfies.length)
    try {
      const descriptor = await readSelfie(s.url)
      const descriptor2 = s.url2 ? await readSelfie(s.url2) : null
      await api.post(`${peopleBase(projectId)}/selfie`, { guestId: s.guestId, descriptor, descriptor2 })
    } catch {
      failed++
    }
  }
  return failed
}

/** One photo's faces, read from `picture` (the original when we have it), sent to be compared. */
export async function readPhoto(projectId: string, photoId: string, picture: Blob, run?: Run) {
  const found = await readFaces(picture)
  await send(projectId, photoId, found.aspect, found.faces.map(({ box, descriptor, low, look }) => ({ box, descriptor, ...(low ? { low: true as const } : {}), ...(look ? { look } : {}) })), run)
}

export interface UploadReading {
  queued: number
  read: number
  failed: number
  /** The second look at the photos, once the upload is over. */
  checking?: { done: number; total: number }
  /** Once it is over: photos found for the guests in this upload, and how many of those only by what the guest wears. */
  added?: number
  byLook?: number
  /** Photos the second look could not finish even after trying again: the Look again button reads them. */
  unchecked?: number
  /** The second face check could not run on this computer. */
  secondCheckFailed?: boolean
  /** Read by the Accurate engine (beta) instead of the standard one. */
  engine?: 'accurate'
  /** The Accurate engine could not start on this computer: no photo was read. */
  engineFailed?: boolean
  /** Why the Accurate engine stopped (the error's own words), for the message the studio sees. */
  engineError?: string
  /** Where the time after the last upload went (ms): waiting for the reading to catch up, the second look, the second face check. */
  timings?: { waitMs: number; lookMs: number; checkMs: number; passes: number }
}

/**
 * Looks for registered guests in the originals while they upload: one photo at a time, alongside the
 * upload, which never waits for it. A photo that can't be read stays "still to read" on the People page.
 */
export function createUploadReader(projectId: string, onChange: (r: UploadReading) => void) {
  const state: UploadReading = { queued: 0, read: 0, failed: 0 }
  const run = createRun()
  let stopped = false
  let chain: Promise<unknown> = (async () => {
    await loadFaceEngine()
    const data = await api.get<FacePeopleDto>(peopleBase(projectId))
    await readNewSelfies(projectId, data.selfies)
  })().catch(() => undefined)
  return {
    state,
    push(file: Blob, photoId: string) {
      state.queued++
      onChange({ ...state })
      chain = chain.then(async () => {
        if (stopped) return
        try {
          await readPhoto(projectId, photoId, file, run)
          state.read++
        } catch {
          state.failed++
        }
        onChange({ ...state })
      })
    },
    /**
     * Resolves when everything pushed so far has been tried and looked at once more (or reading was stopped).
     * The second look is the strong one (as "Look again" on the People page): the server compares with more of
     * each guest's found photos and, where a face is unclear, by what they wear. It uses the faces kept from the
     * first look, so no photo is opened again; both steps are done within the first upload.
     * What the second face check adds teaches the server more about each guest, so the second look is made once
     * more, and the check again, for as long as that keeps finding photos (at most MAX_PASSES times): the same
     * result as pressing Look again afterwards. When the first pass finds nothing more, nothing extra is done.
     */
    async done() {
      const t0 = performance.now()
      await chain
      if (!stopped) {
        const timings = { waitMs: performance.now() - t0, lookMs: 0, checkMs: 0, passes: 0 }
        run.again = true
        let checked = 0
        // The passes share one session: the second model stays loaded and nothing is worked out twice.
        const session = createSecondCheckSession()
        try {
          for (let pass = 0; pass < MAX_PASSES && !stopped; pass++) {
            timings.passes++
            const lookStart = performance.now()
            const stillLearning = await lookAgain(
              projectId,
              run,
              (done, total) => onChange({ ...state, checking: { done, total } }),
              () => stopped,
              true,
              RETRY_WAITS_MS,
              true,
            )
            timings.lookMs += performance.now() - lookStart
            if (stopped) break
            // AuraFace's second opinion on the "please check" photos. If it can't run here, they stay for the studio.
            const checkStart = performance.now()
            const added = await secondCheck(projectId, undefined, () => stopped, session).catch(() => {
              state.secondCheckFailed = true
              return null
            })
            timings.checkMs += performance.now() - checkStart
            if (added === null) break
            checked += added
            // Another pass only when it can find more: the check added photos, or the look had not settled yet.
            if (!run.left.size || !(added > 0 || stillLearning)) break
          }
        } finally {
          session.close()
        }
        run.left.clear()
        run.kept = 0
        state.added = run.added + checked
        state.timings = timings
        state.byLook = run.byLook
        state.unchecked = run.missed.size
        onChange({ ...state })
      }
      return { ...state }
    },
    stop() {
      stopped = true
    },
  }
}
