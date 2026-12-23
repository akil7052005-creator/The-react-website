// The live folder (Face Recognition, during the event): the studio points Wedmanage at a folder on its computer, for
// example the one a camera sends its photos to over FTP, and the photos that arrive in it go up by themselves. This file
// is the part with no screen and no network: walking the folder, deciding when a photo has finished arriving, and when
// a group of them is sent. The sending itself is in liveRunner.ts. Unit-tested.

import { mediaOf } from '../../selection/folderUpload'
import { isOwnCopyFolder, type DirEntryHandle, type FileEntryHandle } from '../../selection/localCopy'

/** The folder is looked at this often (ms). */
export const LIVE_SCAN_MS = 20_000
/** Photos wait at most this long for more to join them before a group goes up (ms). */
export const LIVE_BATCH_WAIT_MS = 90_000
/** A group goes up as soon as this many are waiting, and is never larger. */
export const LIVE_BATCH_MAX = 40
/** A photo that did not go up is tried this many times in all before it is given up. */
export const LIVE_TRIES = 3
/** While watching, the Live tab asks this often whether some guest still has photos to be searched (ms). */
export const LIVE_CATCH_UP_MS = 45_000
/** The longest wait between two such questions when searching keeps leaving the same photos behind (ms). */
export const LIVE_CATCH_UP_MAX_MS = 10 * 60_000
/** After this many searches in a row that left the same number of photos behind, it stops searching until that number changes. */
export const LIVE_CATCH_UP_STUCK = 3
/** Subfolders are followed this deep (a camera may make one folder a day). */
const MAX_DEPTH = 6
/** A folder with more photos than this is only looked at up to this many. */
const MAX_FILES = 20_000

/** A photo found in the folder: where it is below the folder, how big, and when it last changed. */
export interface Candidate {
  /** "Day 1/IMG_0001.JPG": the way to it from the picked folder. */
  path: string
  name: string
  size: number
  lastModified: number
  handle: FileEntryHandle
}

/** Calls `visit` for every photo below `root` (subfolders too), skipping hidden folders and our own copy folders. */
export async function walkImages(root: DirEntryHandle, visit: (path: string, handle: FileEntryHandle) => Promise<void> | void) {
  let seen = 0
  const walk = async (dir: DirEntryHandle, base: string, depth: number) => {
    for await (const entry of dir.values()) {
      if (seen >= MAX_FILES) return
      if (entry.kind === 'file') {
        if (mediaOf(entry.name) !== 'image') continue
        seen++
        await visit(base + entry.name, entry)
      } else if (depth < MAX_DEPTH && !entry.name.startsWith('.') && !isOwnCopyFolder(entry.name)) {
        await walk(entry, `${base}${entry.name}/`, depth + 1)
      }
    }
  }
  await walk(root, '', 0)
}

/**
 * What the studio is told when the face finder stopped during a group (the photos are up; only the matching did not run).
 * `reason` is the error's own words.
 */
export function faceFinderNotice(reason: string | undefined): string {
  const next = 'Press “Find guests” on the People page.'
  if (reason && /no guest has a clear registration photo/i.test(reason)) {
    return `Guests were not looked for: no registered guest has a selfie the face finder could read (none registered yet, or the selfies are not clear). Ask guests to retake a clear selfie, then ${next.charAt(0).toLowerCase()}${next.slice(1)}`
  }
  return `The face finder stopped${reason ? ` (${reason})` : ''}, so guests were not looked for. ${next}`
}

/** A photo already in the event, as the studio photo list describes it. */
export interface UpPhoto {
  originalName: string
  relativePath?: string | null
  originalSize?: number | null
}

const norm = (p: string) => p.replace(/\\/g, '/').trim().toLowerCase()

/**
 * Whether a photo of the folder is in the event already (this watch ran before, or the page was reloaded): same name,
 * same place (the path from the picked folder, or from a folder above it) and, when the event knows it, the same size.
 */
export function isUploaded(path: string, size: number, photos: UpPhoto[]): boolean {
  const mine = norm(path)
  const name = mine.slice(mine.lastIndexOf('/') + 1)
  return photos.some((p) => {
    if (norm(p.originalName) !== name) return false
    const there = norm(p.relativePath || p.originalName)
    const samePlace = there === mine || there.endsWith(`/${mine}`) || mine.endsWith(`/${there}`)
    return samePlace && (!p.originalSize || p.originalSize === size)
  })
}

/**
 * Which photos are ready to go up. A photo is ready once two looks in a row (LIVE_SCAN_MS apart) found it the same size
 * and last changed at the same time: until then something may still be writing it (a camera sending over FTP makes a
 * photo appear before it is whole). Ready photos wait for a group to go up (LIVE_BATCH_WAIT_MS, LIVE_BATCH_MAX).
 */
export class LiveWatch {
  private readonly handled = new Set<string>()
  /** In the group that is going up now. */
  private readonly inflight = new Set<string>()
  private readonly seen = new Map<string, { size: number; lastModified: number }>()
  private readonly waiting = new Map<string, { c: Candidate; since: number }>()
  private readonly tries = new Map<string, number>()
  /** Photos that did not go up even after LIVE_TRIES tries. */
  gaveUp = 0

  /** Not looked at again: gone up already, or left alone on purpose. */
  ignore(path: string) {
    this.handled.add(path)
    this.seen.delete(path)
    this.waiting.delete(path)
  }
  isIgnored(path: string) {
    return this.handled.has(path)
  }
  get waitingCount() {
    return this.waiting.size
  }
  /** A photo already waiting for its group, or gone up, is not opened again at each look (a folder can hold thousands). */
  needsLook(path: string) {
    return !this.handled.has(path) && !this.inflight.has(path) && !this.waiting.has(path)
  }

  /** One look at one photo. */
  observe(c: Candidate, now: number) {
    if (this.handled.has(c.path) || this.inflight.has(c.path)) return
    const before = this.seen.get(c.path)
    this.seen.set(c.path, { size: c.size, lastModified: c.lastModified })
    if (!before || before.size !== c.size || before.lastModified !== c.lastModified || c.size === 0) {
      // New, or changed since the last look: still arriving.
      this.waiting.delete(c.path)
      return
    }
    const there = this.waiting.get(c.path)
    if (there) there.c = c
    else this.waiting.set(c.path, { c, since: now })
  }

  /** Whether a group should go up now. */
  due(now: number) {
    if (!this.waiting.size) return false
    if (this.waiting.size >= LIVE_BATCH_MAX) return true
    let oldest = now
    for (const w of this.waiting.values()) oldest = Math.min(oldest, w.since)
    return now - oldest >= LIVE_BATCH_WAIT_MS
  }

  /** The next group, oldest first. They stay out of the waiting list until `sent` or `failed` says how it went. */
  take(): Candidate[] {
    const group = [...this.waiting.values()].sort((a, b) => a.since - b.since).slice(0, LIVE_BATCH_MAX)
    for (const w of group) {
      this.waiting.delete(w.c.path)
      this.inflight.add(w.c.path)
    }
    return group.map((w) => w.c)
  }

  sent(paths: string[]) {
    for (const p of paths) {
      this.inflight.delete(p)
      this.handled.add(p)
      this.seen.delete(p)
      this.tries.delete(p)
    }
  }

  /** These did not go up: they wait for the next group, until they have been tried LIVE_TRIES times. */
  failed(list: Candidate[], now: number) {
    for (const c of list) {
      this.inflight.delete(c.path)
      const n = (this.tries.get(c.path) ?? 0) + 1
      this.tries.set(c.path, n)
      if (n >= LIVE_TRIES) {
        this.handled.add(c.path)
        this.seen.delete(c.path)
        this.gaveUp++
      } else this.waiting.set(c.path, { c, since: now })
    }
  }
}

/**
 * A guest who registers while the folder is watched, or a photo that could not be read, is searched for by itself: every
 * so often the runner asks how many photos are still to be searched for some guest, and searches them (the same search as
 * "Find guests"). This is the bookkeeping: when to ask, and when to stop trying a number that does not go down.
 */
export class LiveCatchUp {
  private nextAt = 0
  private left = 0
  private stuck = 0
  /** The last search went all the way through (it was not stepped aside for a group of new photos). */
  private ranThrough = false

  /** Time to ask again. */
  due(now: number) {
    return now >= this.nextAt
  }

  /** `left` photos are still to be searched. True: search them now (then call `after`). */
  asked(left: number, now: number): boolean {
    // The same photos left behind by a search that went all the way through: it is not getting anywhere.
    if (left > 0 && left === this.left) {
      if (this.ranThrough) this.stuck++
    } else this.stuck = 0
    this.left = left
    this.ranThrough = false
    if (left === 0 || this.stuck >= LIVE_CATCH_UP_STUCK) {
      this.nextAt = now + (left === 0 ? LIVE_CATCH_UP_MS : LIVE_CATCH_UP_MAX_MS)
      return false
    }
    return true
  }

  /** A search has just ended. The wait grows each time the same photos were left behind. */
  after(now: number, ranThrough: boolean) {
    this.ranThrough = ranThrough
    this.nextAt = now + Math.min(LIVE_CATCH_UP_MAX_MS, LIVE_CATCH_UP_MS * 2 ** this.stuck)
  }

  /** The question or the search failed (no internet, signed out): ask again soon, and do not count it. */
  failed(now: number) {
    this.nextAt = now + LIVE_CATCH_UP_MS
  }
}
