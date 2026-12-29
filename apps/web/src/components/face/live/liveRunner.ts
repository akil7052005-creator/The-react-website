// The live folder at work (Face Recognition, during the event): looks at the picked folder every few seconds, and sends the
// photos that have arrived in groups: the same upload as "Upload Folder", then the registered guests are looked for in
// them, so the live pages of the guests fill up. It lives outside the page so that it keeps going when the studio moves
// to another page of Wedmanage; closing or reloading the tab ends it, and the next page that opens carries on from the
// remembered folder and the same totals (see checkResume).

import type { QueryClient } from '@tanstack/react-query'
import type { FaceEventDto, FacePeopleDto, SelectionFolderDto, StudioSelectionPhotoDto, UploadCompleteDto, UploadSign, UploadSignDto } from '@weddyzone/shared'
import { useSyncExternalStore } from 'react'
import { api, isApiError } from '../../../lib/api'
import { fileUrl } from '../../../lib/env'
import { canCopyLocally, type DirEntryHandle } from '../../selection/localCopy'
import { refreshSelection } from '../../selection/selectionUi'
import { copiesOf, stopCopyPool, uploadConcurrency } from '../../selection/upload/copyPool'
import { UploadQueue, type QueueItem } from '../../selection/upload/uploadQueue'
import { fileKey } from '../../selection/upload/uploadStore'
import { scanAccurate } from '../accurate/peopleRun'
import { createAccurateUploadReader } from '../accurate/uploadReader'
import { getEngine } from '../accurate/pref'
import { createUploadReader, peopleBase, type UploadReading } from '../reading'
import { faceFinderNotice, isUploaded, LIVE_SCAN_MS, LiveCatchUp, LiveWatch, walkImages, type Candidate } from './liveFolder'
import { loadLive, markLiveStopped, saveLive, saveLiveCounts, watchingInThisTab, type LiveCounts, type StoredLive } from './liveHandleStore'

/** The event folder the photos go into. */
export const LIVE_EVENT_FOLDER = 'Live photos'

export interface LiveState {
  status: 'idle' | 'watching'
  projectId: string | null
  /** The folder on this computer. */
  folderName: string | null
  scanning: boolean
  lastScan: number | null
  /** Photos in the folder at the last look. */
  found: number
  /** Ready, waiting for their group to go up. */
  waiting: number
  /** Photos sent since watching began. */
  sent: number
  /** Photos given up on after several tries. */
  gaveUp: number
  /** The group going up now. */
  uploading: { done: number; total: number } | null
  /** Looking for guests in the group that went up. */
  reading: UploadReading | null
  /** Looking for guests who registered later in the photos that went up before: what is being done now. */
  catchUp: { text: string; done: number; total: number } | null
  /** Photos in which guests were looked for, and found for. */
  readTotal: number
  addedTotal: number
  notice: { kind: 'warn' | 'error'; text: string } | null
  /** Watching stopped when the page was reloaded and the browser wants the folder allowed again: one click carries on. */
  resumable: { projectId: string; folderName: string } | null
}

const IDLE: LiveState = {
  status: 'idle',
  projectId: null,
  folderName: null,
  scanning: false,
  lastScan: null,
  found: 0,
  waiting: 0,
  sent: 0,
  gaveUp: 0,
  uploading: null,
  reading: null,
  catchUp: null,
  readTotal: 0,
  addedTotal: 0,
  notice: null,
  resumable: null,
}

/** The studio no longer has this event (deleted, or another login's): the server says not found. Any other answer, or none, is not "gone". */
const eventIsGone = (projectId: string) =>
  api.get(`/face-recognition/${projectId}`).then(
    () => false,
    (e: unknown) => isApiError(e) && e.status === 404,
  )

/** PUT to a signed link (storage, or the API itself without a bucket). Rejects with { status }. */
async function putBlob(url: string, blob: Blob, headers: Record<string, string>) {
  let res: Response
  try {
    res = await fetch(url.startsWith('http') ? url : fileUrl(url)!, { method: 'PUT', body: blob, headers })
  } catch {
    throw { status: 0, message: 'Network error' }
  }
  if (!res.ok) throw { status: res.status, message: `Upload failed (${res.status})` }
}

const waitOnline = () => new Promise<void>((resolve) => window.addEventListener('online', () => resolve(), { once: true }))

/** The browser can watch a folder (Chrome or Edge on a computer). */
export const canWatchFolder = canCopyLocally

/** Opens the folder picker; null when the studio closed it. */
export async function pickLiveFolder(): Promise<DirEntryHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker?: (o: { mode: 'read' }) => Promise<DirEntryHandle> }).showDirectoryPicker
  if (!picker) return null
  try {
    return await picker.call(window, { mode: 'read' })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null
    throw e
  }
}

type WakeLockApi = { request(type: 'screen'): Promise<{ release(): Promise<void> }> }

class LiveRunner {
  private state: LiveState = IDLE
  private readonly listeners = new Set<() => void>()
  private token = 0
  private stopped = true
  private dir: DirEntryHandle | null = null
  private watch = new LiveWatch()
  private qc: QueryClient | null = null
  private folderId = ''
  private photos: StudioSelectionPhotoDto[] = []
  private busy = false
  private catchUpPlan = new LiveCatchUp()
  private firstScan = true
  private skipExisting = false
  /** The folder could not be read at the last look. */
  private folderProblem = false
  private wakeUp: (() => void) | null = null
  private queue: UploadQueue | null = null
  private reader: ReturnType<typeof createUploadReader> | null = null
  private lock: { release(): Promise<void> } | null = null
  /** The remembered folder waiting for the studio's click (after a reload, when the browser asks again). */
  private resumeRec: StoredLive | null = null
  /** What is remembered about the folder is written one thing at a time, in order. */
  private remembered: Promise<unknown> = Promise.resolve()
  /** Ending now is not the studio's Stop: the folder stays remembered. */
  private keepOnReload = false

  getState = () => this.state
  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }
  private set(patch: Partial<LiveState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }
  get running() {
    return !this.stopped
  }

  private remember(job: () => Promise<unknown>) {
    this.remembered = this.remembered.then(job, job)
  }

  /** The totals shown on the Live tab are kept with the folder, so a reload carries on from the same numbers. */
  private persistCounts() {
    const { projectId, sent, readTotal, addedTotal } = this.state
    if (projectId) this.remember(() => saveLiveCounts(projectId, { sent, readTotal, addedTotal }))
  }

  /**
   * After this tab was reloaded while watching: carries on watching the folder, from the same totals, by itself when the
   * browser still allows it, or offers one click when it wants the folder allowed again. Nothing happens if the studio
   * pressed Stop, if this tab never watched anything (a folder remembered from an earlier visit is not carried on), or if the
   * event is gone. With no event given it works on every page of Wedmanage; with one, only when that is the event this tab
   * was watching.
   */
  async checkResume(projectId: string | null, qc: QueryClient) {
    if (!this.stopped) return
    const mine = watchingInThisTab.get()
    if (!mine || (projectId && projectId !== mine)) return
    await this.remembered
    const rec = await loadLive(mine)
    if (!this.stopped) return
    if (!rec) return watchingInThisTab.clear()
    // Deleted since (say from another tab), or not this login's event: carrying on, or a link to it, would only say "not found".
    if (await eventIsGone(rec.projectId)) {
      watchingInThisTab.clear()
      this.remember(() => markLiveStopped(rec.projectId))
      return
    }
    if (!this.stopped) return
    const permission = await rec.handle.queryPermission?.({ mode: 'read' }).catch(() => 'denied' as PermissionState)
    if (!this.stopped) return
    if (permission === 'granted') return void (await this.start(rec.projectId, rec.handle, qc, true, rec.counts, true))
    if (permission === 'prompt') {
      this.resumeRec = rec
      this.set({ resumable: { projectId: rec.projectId, folderName: rec.name } })
    }
  }

  /** The studio's click on "Continue watching": the browser's own question about the folder comes first. */
  async resume(qc: QueryClient) {
    const rec = this.resumeRec
    if (!rec || !this.stopped) return
    try {
      const allowed = (await rec.handle.requestPermission?.({ mode: 'read' })) === 'granted'
      if (!allowed) return
      this.resumeRec = null
      await this.start(rec.projectId, rec.handle, qc, true, rec.counts, true)
    } catch {
      this.set({ resumable: null })
    }
  }

  /**
   * Starts watching `dir` for the event `projectId`. `existing`: also send the photos already in the folder. `counts`: the
   * totals to carry on from (after a reload); a new start begins at 0. `carryOn`: this is a carry-on after a reload, so if it
   * cannot start (no internet, signed out) the folder stays remembered and the next reload tries again; a first start that
   * cannot start leaves nothing behind.
   */
  async start(projectId: string, dir: DirEntryHandle, qc: QueryClient, existing: boolean, counts?: LiveCounts, carryOn = false) {
    if (!this.stopped) return
    this.stopped = false
    this.resumeRec = null
    // This tab is watching this event: only a reload of this tab may carry it on.
    watchingInThisTab.set(projectId)
    const token = ++this.token
    this.dir = dir
    this.qc = qc
    this.watch = new LiveWatch()
    this.catchUpPlan = new LiveCatchUp()
    this.firstScan = true
    this.skipExisting = !existing
    this.folderProblem = false
    this.set({ ...IDLE, status: 'watching', projectId, folderName: dir.name, ...(counts ?? {}) })
    // Remembered at once, so that reloading the page (even a moment later) carries on by itself, from the same totals.
    this.remember(() => saveLive(projectId, dir, counts))
    window.addEventListener('beforeunload', this.onUnload)
    try {
      const folders = await api.get<SelectionFolderDto[]>(`/selections/${projectId}/folders`)
      const found = folders.find((f) => f.type === 'photo' && f.name.trim().toLowerCase() === LIVE_EVENT_FOLDER.toLowerCase())
      this.folderId = found ? found.id : (await api.post<SelectionFolderDto>(`/selections/${projectId}/folders`, { name: LIVE_EVENT_FOLDER, type: 'photo' })).id
      // The folder is searched for every registered guest, like any folder of photos.
      await api.post(`${peopleBase(projectId)}/folders`, { folderIds: [this.folderId] })
      this.photos = (await api.get<StudioSelectionPhotoDto[]>(`/selections/${projectId}/photos`).catch(() => [])).filter((p) => p.folderId === this.folderId)
    } catch (e) {
      // It could not start (no internet, signed out): after a reload the folder stays remembered, so a reload tries again by itself.
      this.keepOnReload = carryOn
      this.end(isApiError(e) ? e.message : 'Could not start. Please try again.', 'error')
      return
    }
    if (token !== this.token) return
    void this.holdScreen()
    void this.loop(token)
  }

  /** Stops watching. A group that is going up is cancelled; what already went up stays. */
  stop() {
    if (this.stopped) return
    this.stopped = true
    this.token++
    // Stopped on purpose (or ended with a message): it is not started again by itself after a reload.
    const projectId = this.state.projectId
    if (projectId && !this.keepOnReload) {
      this.remember(() => markLiveStopped(projectId))
      watchingInThisTab.clear()
    }
    this.keepOnReload = false
    this.queue?.cancel()
    this.reader?.stop()
    this.wakeUp?.()
    void this.lock?.release().catch(() => undefined)
    this.lock = null
    document.removeEventListener('visibilitychange', this.onVisible)
    window.removeEventListener('beforeunload', this.onUnload)
    this.set({ status: 'idle', scanning: false, uploading: null, catchUp: null, waiting: 0 })
  }

  /** Stops with a message the studio sees on the Live tab. */
  private end(text: string, kind: 'warn' | 'error') {
    this.stop()
    this.set({ notice: { kind, text } })
  }

  private async loop(token: number) {
    while (!this.stopped && token === this.token) {
      await this.scan()
      if (this.stopped || token !== this.token) return
      if (!this.busy && this.watch.due(Date.now())) void this.sendGroup(token)
      else if (!this.busy && getEngine() === 'accurate' && this.catchUpPlan.due(Date.now())) void this.catchUp(token)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, LIVE_SCAN_MS)
        this.wakeUp = () => {
          clearTimeout(t)
          resolve()
        }
      })
      this.wakeUp = null
    }
  }

  /** One look at the folder. */
  private async scan() {
    if (!this.dir) return
    this.set({ scanning: true })
    let found = 0
    try {
      const now = Date.now()
      await walkImages(this.dir, async (path, handle) => {
        found++
        if (!this.watch.needsLook(path)) return
        if (this.firstScan && this.skipExisting) return void this.watch.ignore(path)
        const f = await handle.getFile()
        if (isUploaded(path, f.size, this.photos)) return void this.watch.ignore(path)
        this.watch.observe({ path, name: handle.name, size: f.size, lastModified: f.lastModified, handle }, now)
      })
      this.firstScan = false
      const recovered = this.folderProblem
      this.folderProblem = false
      this.set({ scanning: false, lastScan: Date.now(), found, waiting: this.watch.waitingCount, gaveUp: this.watch.gaveUp, ...(recovered ? { notice: null } : {}) })
    } catch {
      // The folder was moved or its drive taken out: keep trying, and say so.
      this.folderProblem = true
      this.set({ scanning: false, notice: { kind: 'warn', text: 'Cannot read the folder right now. Check that the drive or network folder is connected; it is tried again every few seconds.' } })
    }
  }

  /** The next group of photos goes up, then the registered guests are looked for in it. */
  private async sendGroup(token: number) {
    if (this.busy || !this.qc) return
    this.busy = true
    const projectId = this.state.projectId!
    const group = this.watch.take()
    const failed: Candidate[] = []
    const sentPaths: string[] = []
    try {
      const items: QueueItem[] = []
      const files = new Map<string, File>()
      const byKey = new Map<string, Candidate>()
      for (const c of group) {
        try {
          const file = await c.handle.getFile()
          const key = fileKey({ relativePath: c.path, size: file.size, lastModified: file.lastModified })
          items.push({ key, file, relativePath: c.path, folderId: this.folderId })
          files.set(key, file)
          byKey.set(key, c)
        } catch {
          failed.push(c)
        }
      }
      if (!items.length) return
      // Guests who registered since the last group are looked for too: the reader starts from the guest list as it is now.
      const guests = await api.get<FaceEventDto>(`/face-recognition/${projectId}`).then((d) => d.stats.guests).catch(() => 0)
      let reader: ReturnType<typeof createUploadReader> | null = null
      if (guests > 0) {
        reader = (getEngine() === 'accurate' ? createAccurateUploadReader : createUploadReader)(projectId, (r) => this.set({ reading: r }))
        this.reader = reader
        this.set({ reading: { ...reader.state } })
      }
      const total = items.length
      this.set({ uploading: { done: 0, total } })
      const q = new UploadQueue({
        selectionId: projectId,
        items,
        concurrency: uploadConcurrency(),
        deps: {
          copies: copiesOf,
          sign: (body: UploadSign) => api.post<UploadSignDto>('/uploads/sign', body),
          complete: (body) => api.post<UploadCompleteDto>('/uploads/complete', body),
          put: putBlob,
          isOnline: () => navigator.onLine !== false,
          waitOnline,
        },
        onProgress: (p) => this.set({ uploading: { done: p.done, total } }),
        onItem: (r) => {
          const c = byKey.get(r.key)!
          if (r.outcome === 'failed') failed.push(c)
          else {
            sentPaths.push(c.path)
            // A photo that cannot be opened is skipped for good: not tried again, and not counted as sent.
            if (r.outcome === 'uploaded') reader?.push(files.get(r.key)!, r.photoId)
          }
        },
      })
      this.queue = q
      const outcome = await q.run()
      this.queue = null
      const uploaded = q.state.uploaded
      this.set({ uploading: null, sent: this.state.sent + uploaded })
      this.persistCounts()
      if (outcome.stopped) {
        const limit = outcome.stopped.code === 'PLAN_LIMIT'
        // Not tried again right away: the studio sees why, and starts again when it is sorted.
        for (const c of group) if (!sentPaths.includes(c.path) && !failed.includes(c)) failed.push(c)
        this.end(limit ? `${outcome.stopped.message} Live upload stopped; the photos waiting stay in your folder.` : outcome.stopped.message, limit ? 'warn' : 'error')
      }
      if (reader) {
        if (this.stopped) reader.stop()
        const r = await reader.done()
        this.reader = null
        // Stopping the watch also stops the reader, which looks like a failure from inside: say nothing then.
        const failed = r.engineFailed && !this.stopped
        if (failed) console.error('Live folder: the face finder stopped:', r.engineError)
        this.set({
          reading: null,
          readTotal: this.state.readTotal + r.read,
          addedTotal: this.state.addedTotal + (r.added ?? 0),
          ...(failed ? { notice: { kind: 'warn' as const, text: faceFinderNotice(r.engineError) } } : {}),
        })
        this.persistCounts()
      }
    } catch (e) {
      failed.push(...group.filter((c) => !sentPaths.includes(c.path) && !failed.includes(c)))
      if (!this.stopped) this.set({ notice: { kind: 'warn', text: `A group of photos did not go up (${isApiError(e) ? e.message : (e as Error).message || 'unknown error'}). It is tried again.` } })
    } finally {
      this.busy = false
      this.queue = null
      this.reader = null
      stopCopyPool()
      this.watch.sent(sentPaths)
      this.watch.failed(failed, Date.now())
      this.set({ uploading: null, waiting: this.watch.waitingCount, gaveUp: this.watch.gaveUp })
      if (this.qc) {
        void this.qc.invalidateQueries({ queryKey: ['face'] })
        refreshSelection(this.qc, projectId)
      }
      // More may have piled up while this group went up.
      if (!this.stopped && token === this.token && this.watch.due(Date.now())) void this.sendGroup(token)
    }
  }

  /**
   * A guest who registered after some photos went up (or a photo that could not be read) is searched for by itself: this
   * asks how many photos are still to be searched for some guest, and runs the same search as "Find guests". Photos read
   * before on this computer are only compared, not read again. It steps aside as soon as a group of new photos is ready.
   */
  private async catchUp(token: number) {
    if (this.busy || !this.qc) return
    this.busy = true
    const projectId = this.state.projectId!
    const give = () => this.stopped || token !== this.token
    try {
      const data = await api.get<FacePeopleDto>(`${peopleBase(projectId)}?engine=accurate`)
      if (give()) return
      // Nobody to look for yet: the photos wait until a guest registers (the face finder is not started for nothing).
      const left = data.guests.length ? data.pending.length : 0
      if (!this.catchUpPlan.asked(left, Date.now())) return
      const r = await scanAccurate({
        projectId,
        again: false,
        quiet: true,
        progress: (text, done = 0, total = 0) => {
          if (!give()) this.set({ catchUp: { text, done, total } })
        },
        stopped: () => give() || this.watch.due(Date.now()),
        refresh: () => void this.qc?.invalidateQueries({ queryKey: ['face'] }),
      })
      if (give()) return
      this.set({ addedTotal: this.state.addedTotal + r.added })
      this.persistCounts()
      this.catchUpPlan.after(Date.now(), r.complete)
    } catch (e) {
      if (give()) return
      console.error('Live folder: looking for late guests failed:', e)
      this.catchUpPlan.failed(Date.now())
    } finally {
      this.busy = false
      stopCopyPool()
      if (token === this.token) {
        this.set({ catchUp: null })
        if (this.qc) void this.qc.invalidateQueries({ queryKey: ['face'] })
        // A group may have become ready while this ran.
        if (!this.stopped && this.watch.due(Date.now())) void this.sendGroup(token)
      }
    }
  }

  /** Closing the tab ends the watching: the browser asks first. */
  private onUnload = (e: BeforeUnloadEvent) => e.preventDefault()

  private onVisible = () => {
    if (document.visibilityState === 'visible' && !this.stopped && !this.lock) void this.holdScreen()
  }

  /** Keeps the screen (and so the computer) awake while watching. A browser without it just does not. */
  private async holdScreen() {
    const wl = (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock
    if (!wl) return
    try {
      this.lock = await wl.request('screen')
      document.addEventListener('visibilitychange', this.onVisible)
      // The browser lets it go when the tab is hidden: it is asked for again when the tab is shown.
      ;(this.lock as unknown as EventTarget).addEventListener?.('release', () => {
        this.lock = null
      })
    } catch {
      this.lock = null
    }
  }
}

export const liveRunner = new LiveRunner()

export const useLiveState = () => useSyncExternalStore(liveRunner.subscribe, liveRunner.getState)
