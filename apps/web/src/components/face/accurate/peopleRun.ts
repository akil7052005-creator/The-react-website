// The People page's "Find guests" / "Look again" with the Accurate engine (beta): the guests' registration photos and
// then every photo still to read are read on this computer, compared right here, and only the photos that are a
// guest's are sent. Same buttons and progress as the standard engine.

import type { FacePeopleDto } from '@weddyzone/shared'
import { toast } from 'sonner'
import { api } from '../../../lib/api'
import type { DirEntryHandle, FileEntryHandle } from '../../selection/localCopy'
import { fetchPicture } from '../engine'
import { findOriginals } from '../originals'
import { peopleBase } from '../reading'
import { closeAccurate, loadAccurate } from './pool'
import { createAccurateRun, includeRead, inParallel, keptReading, lookAgain, matchKept, readAndSend, readGuests } from './run'

const nf = new Intl.NumberFormat('en-IN')
const count = (n: number) => `${nf.format(n)} photo${n === 1 ? '' : 's'}`
/** Stop after this many photos in a row fail (no internet, signed out). */
const MAX_FAILS = 5

export interface AccurateScan {
  projectId: string
  /** `again`: every photo is read again, not only the new ones (Look again). */
  again: boolean
  /** The folder on this computer to read from instead of the smaller stored copies. */
  originals?: DirEntryHandle
  progress: (text: string, done?: number, total?: number) => void
  stopped: () => boolean
  /** Called now and then while photos are read, so the page shows what has been found so far. */
  refresh: () => void
  /** No pop-ups: the Live tab runs this by itself and shows its own line. */
  quiet?: boolean
}

export interface AccurateScanResult {
  /** Photos added to guests. */
  added: number
  /** Photos that could not be read or compared. */
  failed: number
  /** It went all the way through: it was not stopped part way (photos that could not be read do not change that). */
  complete: boolean
}

const hush = { success: () => 0, error: () => 0, info: () => 0, warning: () => 0 }

/** Runs the whole thing; the caller shows errors (a thrown error is "could not read the photos"). */
export async function scanAccurate(o: AccurateScan): Promise<AccurateScanResult> {
  const { projectId, again } = o
  const say: Pick<typeof toast, 'success' | 'error' | 'info' | 'warning'> = o.quiet ? hush : toast
  const nothing = (complete: boolean): AccurateScanResult => ({ added: 0, failed: 0, complete })
  o.progress('Getting the Accurate engine ready (about 80 MB the first time)…', 0, 0)
  const pool = await loadAccurate()
  try {
    const first = await api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate`)
    const { guests, failed: noPhoto } = await readGuests(pool, first.selfies, (i, n) => o.progress(`Reading guest photo ${i} of ${n}`, i, n), o.stopped)
    if (o.stopped()) {
      say.success('Stopped.')
      return nothing(false)
    }
    if (!guests.length) {
      say.error('No guest has a clear photo yet, so nothing can be matched. Ask them to register again with a clear photo.')
      return nothing(true)
    }

    const data = await api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate${again ? '&all=1' : ''}`)
    if (!data.pending.length) {
      say.success('No new photos to read')
      return nothing(true)
    }
    const run = createAccurateRun(guests, data.taught, data.rejected)
    let found = new Map<string, FileEntryHandle>()
    if (o.originals) {
      o.progress('Finding the originals…', 0, 0)
      found = await findOriginals(o.originals, data.pending)
      if (found.size < data.pending.length) say.info(`${nf.format(data.pending.length - found.size)} originals not found: their stored copies are read instead.`)
    }

    let failed = noPhoto
    let row = 0
    let read = 0
    let reused = 0
    let lastRefresh = Date.now()
    let fatal: unknown = null
    await inParallel(
      data.pending,
      // Reading is done by the engine's workers, two photos at a time keep them busy; photos read before only need telling the server, which waits on the network.
      4,
      async (p) => {
        o.progress(again ? `Looking again for missed photos… ${nf.format(read + 1)} of ${nf.format(data.pending.length)}` : `Reading photo ${nf.format(read + 1)} of ${nf.format(data.pending.length)}`, read, data.pending.length)
        try {
          const handle = found.get(p.photoId)
          const kept = await keptReading(projectId, p.photoId, Boolean(handle))
          if (kept) {
            await matchKept(projectId, run, p.photoId, kept)
            reused++
          } else {
            const stored = () => fetchPicture(p.url).then((b) => readAndSend(projectId, pool, run, p.photoId, b))
            // An original the browser can't open (RAW, HEIC) falls back to the stored copy.
            if (handle) await handle.getFile().then((f) => readAndSend(projectId, pool, run, p.photoId, f, true)).catch(stored)
            else await stored()
          }
          row = 0
        } catch (e) {
          failed++
          if (++row >= MAX_FAILS) fatal = e
        }
        read++
        if (Date.now() - lastRefresh > 8000) {
          lastRefresh = Date.now()
          o.refresh()
        }
      },
      () => o.stopped() || fatal !== null,
    )
    if (fatal) throw fatal

    // What the guests' sure photos teach is used on every photo kept: no photo is opened twice. Find guests read only
    // the new photos, so the ones read before on this computer join that second look too.
    if (!o.stopped() && !again) {
      await api
        .get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate&all=1`)
        .then((every) => includeRead(projectId, run, every.pending.map((p) => p.photoId), new Set(), o.stopped))
        .catch(() => undefined)
    }
    if (!o.stopped()) {
      const text = again ? 'Looking again for missed photos' : 'Checking the photos once more with the guests found'
      await lookAgain(projectId, run, (i, n) => o.progress(`${text}: ${nf.format(i + 1)} of ${nf.format(n)}`, i, n), o.stopped, pool)
    }

    if (failed) say.error(`${failed} could not be read. Press Find guests to try them again.`)
    else if (o.stopped()) say.success('Stopped. What was read is saved.')
    else {
      const text = (run.added ? `${count(run.added)} more found for your guests.` : 'No more photos found.') + (run.maybe ? ` ${count(run.maybe)} to check.` : '')
      const kept = reused ? ` ${count(reused)} already read on this computer were not read again.` : ''
      if (run.missed.size) say.warning(`${text} ${count(run.missed.size)} could not be checked the second time: press Look again once more.`)
      else say.success(text + kept)
    }
    return { added: run.added, failed: failed + run.missed.size, complete: !o.stopped() }
  } finally {
    closeAccurate()
  }
}
