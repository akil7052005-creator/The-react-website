// The Accurate engine while photos upload: the same job as createUploadReader (reading.ts) and the same interface, so
// the upload dialog uses either. Each original is read on this computer as soon as it has uploaded, never holding the
// upload up; when the upload is over, the second look is made, all in this browser.

import type { FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../../lib/api'
import { peopleBase, type UploadReading } from '../reading'
import { closeAccurate, loadAccurate } from './pool'
import { createAccurateRun, includeRead, lookAgain, readAndSend, readGuests, type AccurateRun } from './run'

/**
 * Photos read at the same time, at least: while one photo's faces are being read, the next one's are being found.
 * Once the engine is open this grows to one more than it has workers, so a worker is never idle while a photo waits
 * for the server's answer (that wait holds a photo's place but uses none of the computer).
 */
const PHOTOS_AT_ONCE = 2

export function createAccurateUploadReader(projectId: string, onChange: (r: UploadReading) => void) {
  const state: UploadReading = { queued: 0, read: 0, failed: 0 }
  let stopped = false
  let opened = false
  const ready = (async () => {
    const pool = await loadAccurate()
    opened = true
    const data = await api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate`)
    const { guests } = await readGuests(pool, data.selfies, undefined, () => stopped)
    if (!guests.length) throw new Error('No guest has a clear registration photo')
    return { pool, run: createAccurateRun(guests, data.taught, data.rejected) }
  })()
  ready.catch(() => undefined)

  /** The event's other photos already read on this computer join the second look; if that can't be done, it looks at this upload's alone. */
  const addEarlier = async (run: AccurateRun) => {
    try {
      const [every, unread] = await Promise.all([
        api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate&all=1`),
        api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate`),
      ])
      await includeRead(projectId, run, every.pending.map((p) => p.photoId), new Set(unread.pending.map((p) => p.photoId)), () => stopped)
    } catch {
      // Nothing earlier to add, or the server could not be asked.
    }
  }

  const queue: { file: Blob; photoId: string }[] = []
  let atOnce = PHOTOS_AT_ONCE
  let active = 0
  let idle: (() => void)[] = []
  const settle = () => {
    if (!active && (stopped || !queue.length)) {
      idle.forEach((r) => r())
      idle = []
    }
  }
  const pump = () => {
    while (active < atOnce && queue.length && !stopped) {
      const { file, photoId } = queue.shift()!
      active++
      void (async () => {
        try {
          const { pool, run } = await ready
          await readAndSend(projectId, pool, run, photoId, file, true)
          state.read++
        } catch {
          state.failed++
        }
        active--
        onChange({ ...state })
        pump()
        settle()
      })()
    }
    settle()
  }

  ready.then(
    ({ pool }) => {
      atOnce = Math.max(PHOTOS_AT_ONCE, pool.size + 1)
      pump()
    },
    () => undefined,
  )

  return {
    state,
    push(file: Blob, photoId: string) {
      state.queued++
      onChange({ ...state })
      queue.push({ file, photoId })
      pump()
    },
    /** Resolves when everything pushed so far has been tried and looked at once more (or reading was stopped). */
    async done() {
      const t0 = performance.now()
      if (active || (queue.length && !stopped)) await new Promise<void>((resolve) => idle.push(resolve))
      const timings = { waitMs: performance.now() - t0, lookMs: 0, checkMs: 0, passes: 0 }
      state.engine = 'accurate'
      try {
        const { run, pool } = await ready
        if (!stopped) {
          const lookStart = performance.now()
          await addEarlier(run)
          await lookAgain(projectId, run, (done, total) => onChange({ ...state, checking: { done, total } }), () => stopped, pool)
          timings.lookMs = performance.now() - lookStart
          timings.passes = run.looks
        }
        state.added = run.added
        state.unchecked = run.missed.size
        state.timings = timings
        run.held.clear()
        run.kept = 0
      } catch (e) {
        // The engine could not start (or no guest could be read): nothing was read, and the People page still lists every photo.
        state.engineFailed = true
        state.engineError = e instanceof Error ? e.message : String(e)
      } finally {
        if (opened) closeAccurate()
        opened = false
      }
      onChange({ ...state })
      return { ...state }
    },
    stop() {
      stopped = true
      settle()
    },
  }
}
