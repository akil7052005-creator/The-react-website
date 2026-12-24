import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ONLINE_BYTES_PER_PHOTO,
  type FacePeopleDto,
  type SelectionFolderDto,
  type StudioSelectionPhotoDto,
  type UploadCompleteDto,
  type UploadLimitsDto,
  type UploadSign,
  type UploadSignDto,
} from '@weddyzone/shared'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { useFaceLive } from '../face/faceApi'
import { EngineToggle } from '../face/accurate/EngineToggle'
import { getEngine } from '../face/accurate/pref'
import { createAccurateUploadReader } from '../face/accurate/uploadReader'
import { createUploadReader, peopleBase, type UploadReading } from '../face/reading'
import { Modal } from '../Modal'
import { Spinner } from '../ui'
import { newPhotosFor, rejectReason, relativePathOf, scanInputFiles, splitUploaded, targetsOf, toRow, type FolderRow, type PickedFolder, type SkippedFile } from './folderUpload'
import { refreshSelection } from './selectionUi'
import { copiesOf, stopCopyPool, uploadConcurrency } from './upload/copyPool'
import { etaLabel, UploadQueue, type ItemResult, type QueueItem, type QueueProgress } from './upload/uploadQueue'
import { fileKey, progressWriter, uploadStore, type SavedUpload } from './upload/uploadStore'

export const UPLOAD_LIMITS_KEY = ['upload-limits'] as const

/** "1.2 GB", "96 MB", "480 KB". */
export function formatBytes(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

/** "45s", "3m 10s". */
function tookText(ms: number) {
  const s = Math.round(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`
}

/** The reminder shown in the upload box and on the event page. */
export const ORIGINALS_REMINDER = 'Originals are not stored online. Keep your original folder on this computer until delivery.'

interface RowProgress {
  done: number
  uploaded: number
  failed: { name: string; error: string }[]
  skipped: SkippedFile[]
}
const emptyRow = (): RowProgress => ({ done: 0, uploaded: 0, failed: [], skipped: [] })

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

/** Event folders an upload is writing into right now (the folder/photo X waits for it to finish). */
export const uploadingFolderIds = new Set<string>()

export interface UploadFoldersHandle {
  /** Opens the folder picker. Call it straight from the click that opens the dialog. */
  pick: () => void
  /**
   * Uploads picked photos into a folder that already exists (Upload Photos inside a folder): same
   * queue, progress and toasts as a folder upload. Resolves true when an upload started (open the
   * dialog to show it), false when nothing was left to upload.
   */
  uploadInto: (folder: SelectionFolderDto, files: File[]) => Promise<boolean>
}

/**
 * "Select Folders to Upload": pick a folder (its subfolders become albums), see each album with its
 * photo count and the size online, then upload. Each photo becomes a 2048 px preview and a 400 px
 * thumbnail in the browser (Web Workers), uploaded straight to storage with signed links; the
 * original never leaves this computer. Pause, resume, cancel; offline pauses on its own; a closed
 * tab can resume (progress is kept in IndexedDB, the folder is picked again).
 */
export function UploadFoldersModal({
  ref,
  open,
  onClose,
  selectionId,
  folders,
}: {
  ref?: Ref<UploadFoldersHandle>
  open: boolean
  onClose: () => void
  selectionId: string
  /** The event's folders now, for the duplicate check. */
  folders: SelectionFolderDto[]
}) {
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<FolderRow[]>([])
  const [rowProgress, setRowProgress] = useState<Record<string, RowProgress>>({})
  const [progress, setProgress] = useState<QueueProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [finished, setFinished] = useState<{ uploaded: number; skipped: SkippedFile[]; failed: number } | null>(null)
  const [stopped, setStopped] = useState<{ message: string; upgrade: boolean } | null>(null)
  /** An unfinished upload of this event, offered on opening. */
  const [saved, setSaved] = useState<SavedUpload | null>(null)
  const [resuming, setResuming] = useState<SavedUpload | null>(null)
  /** The folder whose photo list is open (to remove single photos). */
  const [openRow, setOpenRow] = useState<string | null>(null)
  const queue = useRef<UploadQueue | null>(null)
  const keySeq = useRef(0)
  const limitsQ = useQuery({ queryKey: UPLOAD_LIMITS_KEY, queryFn: () => api.get<UploadLimitsDto>('/me/upload-limits') })
  // Face Recognition's People page: when this event has registered guests, they can be found as it uploads.
  const faceLive = useFaceLive()
  const faceQ = useQuery({ queryKey: ['face', 'people', selectionId], queryFn: () => api.get<FacePeopleDto>(peopleBase(selectionId)), enabled: open && faceLive, retry: false, meta: { silent: true } })
  const guestCount = faceQ.data?.guests.length ?? 0
  const [findGuests, setFindGuests] = useState(true)
  const [reading, setReading] = useState<UploadReading | null>(null)
  const faceReader = useRef<ReturnType<typeof createUploadReader> | null>(null)

  // An unfinished upload of this event? Offer to resume it.
  useEffect(() => {
    if (!open || busy) return
    let live = true
    void uploadStore.get(selectionId).then((u) => {
      if (live) setSaved(u && u.done.length < u.total ? u : null)
    })
    return () => {
      live = false
    }
  }, [open, selectionId, busy])

  // Leaving the page mid-upload stops it (it can be resumed later).
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    const online = () => queue.current?.setOnline(true)
    const offline = () => queue.current?.setOnline(false)
    window.addEventListener('beforeunload', warn)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [busy])

  useEffect(() => () => stopCopyPool(), [])
  useEffect(() => () => faceReader.current?.stop(), [])

  /**
   * Adds picked folders to the list. A folder the event already has (an earlier upload, maybe one
   * that failed part way) is added too: its photos go into that folder, and the ones already in it
   * are left out, so nothing is uploaded twice.
   */
  const addFolders = async (picked: PickedFolder[]) => {
    const limits = limitsQ.data
    const isPhotoFolder = (f: SelectionFolderDto) => (f.type ?? 'photo') === 'photo'
    /** The event's photo folder with this name (any case), if there is one. */
    const inEvent = (name: string) => folders.find((f) => isPhotoFolder(f) && f.name.trim().toLowerCase() === name.trim().toLowerCase())
    const videoFolders = folders.filter((f) => !isPhotoFolder(f)).map((f) => f.name)
    const candidates = picked.map((p) => toRow(p, `f${++keySeq.current}`))
    // The event's photos, only when a picked folder is already there. If they can't be loaded, the
    // server still skips any photo that is already uploaded.
    const uploaded = candidates.some((r) => inEvent(r.name))
      ? await api.get<StudioSelectionPhotoDto[]>(`/selections/${selectionId}/photos`).catch(() => [])
      : []
    const ready: FolderRow[] = []
    for (const row of candidates) {
      const there = inEvent(row.name)
      if (!there || !row.files.length) {
        ready.push(row)
        continue
      }
      const { fresh, already } = splitUploaded(
        row.files,
        uploaded.filter((p) => p.folderId === there.id),
      )
      if (!fresh.length) {
        toast.info(already === 1 ? `The photo in ${row.name} is already uploaded` : `All ${already.toLocaleString('en-IN')} photos in ${row.name} are already uploaded`, {
          id: `uploaded-${row.name}`,
        })
        continue
      }
      ready.push({ ...row, files: fresh, images: fresh.length, existing: { id: there.id, uploaded: already } })
    }
    setRows((current) => {
      const next = [...current]
      for (const row of ready) {
        const reason = rejectReason(
          row,
          next.map((r) => r.name),
          videoFolders,
        )
        if (reason) {
          toast.error(reason.message, { id: `reject-${row.name}`, description: reason.name })
          continue
        }
        if (limits && limits.maxFilesPerUpload !== null) {
          const total = next.reduce((n, r) => n + r.files.length, 0) + row.files.length
          if (total > limits.maxFilesPerUpload) {
            toast.error(`Your ${limits.planName} plan uploads up to ${limits.maxFilesPerUpload.toLocaleString('en-IN')} photos at a time. Upload '${row.name}' separately.`)
            continue
          }
        }
        next.push(row)
      }
      return next
    })
  }

  /** Opens the folder picker. Called straight from the click, so the browser allows it. */
  const pick = () => {
    if (busy) return
    input.current?.click()
  }


  /** X on a folder: gone from the list at once, with "Undo" for 5 seconds. */
  const removeRow = (key: string) => {
    const at = rows.findIndex((x) => x.key === key)
    if (at < 0) return
    const row = rows[at]
    setRows((cur) => cur.filter((x) => x.key !== key))
    if (openRow === key) setOpenRow(null)
    toast(`${row.name} removed`, {
      id: `removed-${key}`,
      duration: 5000,
      action: { label: 'Undo', onClick: () => setRows((cur) => (cur.some((x) => x.key === key) ? cur : [...cur.slice(0, at), row, ...cur.slice(at)])) },
    })
  }
  /** Takes one photo out of a folder before the upload; an emptied folder goes too. */
  const removePhoto = (key: string, file: File) =>
    setRows((cur) =>
      cur.flatMap((r) => {
        if (r.key !== key) return [r]
        const files = r.files.filter((f) => f !== file)
        return files.length ? [{ ...r, files, images: files.length }] : []
      }),
    )

  const reset = () => {
    setRows([])
    setOpenRow(null)
    setRowProgress({})
    setProgress(null)
    setFinished(null)
    setStopped(null)
    setResuming(null)
    setReading(null)
  }

  const close = () => {
    if (busy) return
    reset()
    onClose()
  }

  /** The event folder for each picked folder: reused when it exists (resume), else created. */
  const folderIds = async (list: FolderRow[]) => {
    const ids: Record<string, string> = {}
    const now = await api.get<SelectionFolderDto[]>(`/selections/${selectionId}/folders`).catch(() => folders)
    for (const r of list) {
      const target = targetsOf(r).find((t) => t.type === 'photo')
      if (!target) continue
      const found = now.find((f) => f.type === 'photo' && f.name.trim().toLowerCase() === target.name.trim().toLowerCase())
      ids[r.key] = found ? found.id : (await api.post<SelectionFolderDto>(`/selections/${selectionId}/folders`, { name: target.name, type: 'photo' })).id
    }
    return ids
  }

  /** Start Upload: any unexpected failure ends the upload with an error toast instead of a stuck dialog. */
  const start = async (list: FolderRow[] = rows) => {
    if (!list.length || busy) return
    setBusy(true)
    setFinished(null)
    setStopped(null)
    try {
      await run(list)
    } catch (e) {
      toast.error('Upload failed', { description: isApiError(e) ? e.message : (e as Error).message || 'Something went wrong. Please try again.' })
    } finally {
      uploadingFolderIds.clear()
      setBusy(false)
      queue.current = null
      faceReader.current?.stop()
      faceReader.current = null
      void qc.invalidateQueries({ queryKey: ['face'] })
      refreshSelection(qc, selectionId)
      void qc.invalidateQueries({ queryKey: UPLOAD_LIMITS_KEY })
    }
  }

  const run = async (list: FolderRow[]) => {
    const ids = await folderIds(list)
    for (const fid of Object.values(ids)) uploadingFolderIds.add(fid)
    const resume = resuming
    const doneKeys = new Set(resume?.done ?? [])
    const rowOf = new Map<string, string>()
    const items: QueueItem[] = []
    let alreadyDone = 0
    for (const r of list) {
      for (const f of r.files) {
        const relativePath = relativePathOf(f)
        const key = fileKey({ relativePath, size: f.size, lastModified: f.lastModified })
        if (doneKeys.has(key)) {
          alreadyDone++
          continue
        }
        rowOf.set(key, r.key)
        items.push({ key, file: f, relativePath, folderId: ids[r.key] ?? null, photoId: resume?.inflight[key] })
      }
    }
    // Registered guests are looked for in each original once it has uploaded, without holding the upload up.
    setReading(null)
    const photoFolders = Object.values(ids)
    if (findGuests && guestCount > 0 && photoFolders.length) {
      try {
        await api.post(`${peopleBase(selectionId)}/folders`, { folderIds: photoFolders })
        faceReader.current = (getEngine() === 'accurate' ? createAccurateUploadReader : createUploadReader)(selectionId, setReading)
        setReading({ ...faceReader.current.state })
      } catch {
        toast.error('Guests won’t be looked for during this upload. Use “Find guests” on the People page afterwards.')
      }
    }
    const fileOf = new Map(items.map((i) => [i.key, i.file]))

    const total = items.length + alreadyDone
    const writer = progressWriter({ selectionId, total, done: [...doneKeys], inflight: { ...(resume?.inflight ?? {}) }, folders: list.map((r) => r.name) })
    writer.flush()

    const perRow: Record<string, RowProgress> = Object.fromEntries(list.map((r) => [r.key, emptyRow()]))
    setRowProgress({ ...perRow })
    const skippedAll: SkippedFile[] = []
    const onItem = (r: ItemResult) => {
      const rk = rowOf.get(r.key)!
      const p = perRow[rk]
      const name = r.key.split('|')[0]
      p.done++
      if (r.outcome === 'uploaded') {
        p.uploaded++
        faceReader.current?.push(fileOf.get(r.key)!, r.photoId)
      } else if (r.outcome === 'skipped') {
        p.skipped.push({ name, reason: r.reason })
        skippedAll.push({ name, reason: r.reason })
      } else p.failed.push({ name, error: r.error })
      if (r.outcome !== 'failed') writer.finished(r.key)
      setRowProgress({ ...perRow, [rk]: { ...p } })
    }

    const q = new UploadQueue({
      selectionId,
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
      onProgress: (p) => setProgress({ ...p, done: p.done + alreadyDone, total }),
      onItem,
      onSigned: (key, photoId) => writer.signed(key, photoId),
    })
    queue.current = q
    setProgress({ ...q.state, done: alreadyDone, total })
    const outcome = await q.run()
    writer.flush()
    const s = q.state

    if (faceReader.current) {
      if (outcome.cancelled) faceReader.current.stop()
      const r = await faceReader.current.done()
      if (!outcome.cancelled && r.queued) {
        const guess = r.byLook ? `${r.byLook.toLocaleString('en-IN')} found only by what the guest wears: please check ${r.byLook === 1 ? 'it' : 'them'}. ` : ''
        // The second look and the second face check run unseen: say so when they could not finish, so the studio presses Look again.
        const unfinished = [
          r.engineFailed ? 'The Accurate engine could not start on this computer, so no photo was read. Untick “Use the Accurate engine” in this window to use the standard engine.' : '',
          r.unchecked ? `${r.unchecked.toLocaleString('en-IN')} photo${r.unchecked === 1 ? '' : 's'} could not be checked a second time.` : '',
          r.secondCheckFailed ? 'The second face check could not run on this computer.' : '',
        ].filter(Boolean)
        const again = unfinished.length ? `${unfinished.join(' ')} Press “Look again for missed photos” on the People page. ` : ''
        // Where the wait after the last upload went, when it was long enough to notice.
        const t = r.timings
        const took = t && t.waitMs + t.lookMs + t.checkMs >= 5_000
          ? `After the upload, the face check took ${tookText(t.waitMs + t.lookMs + t.checkMs)} (reading ${tookText(t.waitMs)}, second look ${tookText(t.lookMs)}${r.engine === 'accurate' ? '' : `, double-check ${tookText(t.checkMs)}`}${t.passes > 1 ? `, ${t.passes} passes` : ''}). `
          : ''
        const show = unfinished.length ? toast.warning : toast.success
        show(`Looked for guests in ${r.read.toLocaleString('en-IN')} photo${r.read === 1 ? '' : 's'}`, {
          description: guess + again + took + (r.read < r.queued ? 'The rest are listed on the People page as still to read.' : 'Check them on the Face Recognition People page.'),
          duration: unfinished.length ? 20_000 : 10_000,
        })
      }
    }

    if (outcome.cancelled) {
      toast.info(`Upload cancelled — ${s.uploaded} of ${items.length} photos uploaded`, { description: 'Open Upload Folder again to resume.' })
      reset()
      onClose()
      return
    }
    if (outcome.stopped) {
      const upgrade = outcome.stopped.code === 'PLAN_LIMIT'
      setStopped({ message: outcome.stopped.message, upgrade })
      // Trying again carries on: the photos already uploaded are skipped.
      setResuming({ ...writer.state, updatedAt: Date.now() })
      return
    }
    // Files that aren't photos (notes, .xmp sidecars…) are ignored quietly; only photos that couldn't go up are listed.
    const skipped = skippedAll
    setFinished({ uploaded: s.uploaded + alreadyDone, skipped, failed: s.failed })
    if (!s.failed) await uploadStore.clear(selectionId)
    // Retry failed: the next Start Upload skips what is already done.
    else setResuming({ ...writer.state, updatedAt: Date.now() })
    if (!s.failed && !skipped.length) {
      const n = s.uploaded + alreadyDone
      toast.success(`${n.toLocaleString('en-IN')} photo${n === 1 ? '' : 's'} uploaded`)
      reset()
      onClose()
    } else if (s.failed) {
      toast.error(`${s.failed} photo${s.failed === 1 ? '' : 's'} didn't upload`, { description: 'Start the upload again to retry them; the rest are skipped.' })
    }
  }

  const uploadInto = async (folder: SelectionFolderDto, files: File[]) => {
    if (busy) {
      toast.error('Wait for the current upload to finish')
      return false
    }
    // The folder's photos now (not a cached list), to skip the ones already in it.
    const photos = await qc
      .fetchQuery({ queryKey: ['selection-photos', selectionId], queryFn: () => api.get<{ folderId: string | null; originalName: string }[]>(`/selections/${selectionId}/photos`), staleTime: 0 })
      .catch(() => [])
    const { fresh, duplicates, notPhotos } = newPhotosFor(files, photos.filter((p) => p.folderId === folder.id).map((p) => p.originalName))
    if (duplicates) toast.info(`${duplicates.toLocaleString('en-IN')} photo${duplicates === 1 ? '' : 's'} skipped: already in ${folder.name}`)
    if (!fresh.length) {
      if (!duplicates) toast.error('No photos to upload', { description: notPhotos ? 'Only photos can be uploaded here.' : undefined })
      return false
    }
    const limits = limitsQ.data
    if (limits && limits.maxFilesPerUpload !== null && fresh.length > limits.maxFilesPerUpload) {
      toast.error(`Your ${limits.planName} plan uploads up to ${limits.maxFilesPerUpload.toLocaleString('en-IN')} photos at a time. Pick fewer photos.`)
      return false
    }
    // Same name as the folder: the upload finds the existing folder by name and adds to it.
    const row = toRow({ name: folder.name, files: fresh }, `f${++keySeq.current}`)
    setRows([row])
    void start([row])
    return true
  }
  useImperativeHandle(ref, () => ({ pick, uploadInto }))

  const photoCount = rows.reduce((n, r) => n + r.files.length, 0)
  const originalBytes = rows.reduce((n, r) => n + r.files.reduce((m, f) => m + f.size, 0), 0)
  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0
  const anyFailed = Object.values(rowProgress).some((p) => p.failed.length > 0)

  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        // @ts-expect-error non-standard attributes for picking a folder
        webkitdirectory=""
        directory=""
        aria-label="Choose a folder to upload"
        data-testid="folder-input"
        onChange={(e) => {
          if (e.target.files?.length) {
            const { folders: picked } = scanInputFiles(e.target.files)
            if (picked.length) void addFolders(picked)
            else toast.error('No photos to upload', { description: 'Empty folders, hidden files and “Selected - …” folders are skipped.' })
          }
          e.target.value = ''
        }}
      />
      <Modal open={open} onClose={close} title={busy ? 'Uploading' : 'Select Folders to Upload'} className="uf-modal" size="lg" busy={busy}>
        {saved && !busy && !resuming && rows.length === 0 && (
          <div className="uf-resume" role="status" data-testid="upload-resume">
            <i className="bi bi-arrow-repeat" aria-hidden="true" />
            <span>
              <strong>
                Resume {saved.done.length.toLocaleString('en-IN')} of {saved.total.toLocaleString('en-IN')}?
              </strong>{' '}
              Pick the same folder{saved.folders.length ? ` (${saved.folders.slice(0, 3).join(', ')}${saved.folders.length > 3 ? '…' : ''})` : ''} again: photos already uploaded are skipped.
            </span>
            <div className="uf-resume-actions">
              <button
                type="button"
                className="uf-pill"
                onClick={() => {
                  setResuming(saved)
                  pick()
                }}
              >
                Resume
              </button>
              <button
                type="button"
                className="uf-pill ghost"
                onClick={() => {
                  void uploadStore.clear(selectionId)
                  setSaved(null)
                }}
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {busy && progress && (
          <div className="uf-live" data-testid="upload-progress">
            <div className="uf-live-head">
              <strong aria-live="polite">
                Uploading {progress.done.toLocaleString('en-IN')} / {progress.total.toLocaleString('en-IN')}
                {progress.etaSeconds !== null && !progress.paused ? ` · ${etaLabel(progress.etaSeconds)}` : ''}
              </strong>
              <span>{progress.offline ? 'Offline' : progress.paused ? 'Paused' : `${pct}%`}</span>
            </div>
            <div className="uf-track big" role="progressbar" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total} aria-label="Upload progress">
              <span style={{ width: `${pct}%` }} />
            </div>
            {reading && (
              <p className="uf-hint" role="status" data-testid="upload-faces">
                <i className="bi bi-person-bounding-box" aria-hidden="true" />{' '}
                {reading.checking
                  ? `Checking the photos once more with the guests found: ${reading.checking.done.toLocaleString('en-IN')} of ${reading.checking.total.toLocaleString('en-IN')}`
                  : `Looking for registered guests: ${(reading.read + reading.failed).toLocaleString('en-IN')} of ${reading.queued.toLocaleString('en-IN')} uploaded photos`}
              </p>
            )}
            {progress.offline && (
              <p className="uf-offline" role="alert">
                <i className="bi bi-wifi-off" aria-hidden="true" /> You’re offline. The upload is paused and continues when you’re back online.
              </p>
            )}
            <div className="uf-live-actions">
              {progress.paused ? (
                <button type="button" className="uf-pill" onClick={() => queue.current?.resume()} disabled={progress.offline}>
                  <i className="bi bi-play-fill" /> Resume
                </button>
              ) : (
                <button type="button" className="uf-pill ghost" onClick={() => queue.current?.pause()}>
                  <i className="bi bi-pause-fill" /> Pause
                </button>
              )}
              <button type="button" className="uf-pill ghost danger" onClick={() => (queue.current?.cancel(), faceReader.current?.stop())}>
                <i className="bi bi-x-lg" /> Cancel
              </button>
            </div>
          </div>
        )}

        {stopped && (
          <p className="notice danger" role="alert" data-testid="upload-stopped">
            <i className="bi bi-exclamation-octagon" aria-hidden="true" />
            <span>
              {stopped.message}{' '}
              {stopped.upgrade && (
                <Link to="/subscriptions" className="uf-upgrade">
                  Upgrade
                </Link>
              )}
            </span>
          </p>
        )}

        {finished && (
          <div className="uf-done" data-testid="upload-summary">
            <strong>
              {finished.uploaded.toLocaleString('en-IN')} uploaded · {finished.skipped.length.toLocaleString('en-IN')} skipped
              {finished.failed ? ` · ${finished.failed} failed` : ''}
            </strong>
            {finished.skipped.length > 0 && (
              <details className="uf-skipped">
                <summary>Show list</summary>
                <ul>
                  {finished.skipped.map((f, i) => (
                    <li key={`${f.name}-${i}`}>
                      {f.name}: {f.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        <div className="uf-bar">
          <strong>Albums ({rows.length})</strong>
          {rows.length > 0 && !busy && !Object.keys(rowProgress).length && (
            <button
              type="button"
              className="uf-clear"
              onClick={() => {
                setRows([])
                setOpenRow(null)
              }}
            >
              Clear all
            </button>
          )}
          <button type="button" className="uf-add" onClick={pick} disabled={busy}>
            <i className="bi bi-images" /> Add Photo Folder
          </button>
        </div>
        <div className="uf-box" data-testid="selected-folders">
          {rows.map((r) => {
            const p = rowProgress[r.key]
            return (
              <div
                key={r.key}
                className={`uf-row uf-card${p?.failed.length ? ' has-error' : ''}`}
                tabIndex={p ? undefined : 0}
                aria-label={p ? undefined : `${r.name}, ${r.files.length} photos. Press Delete to remove`}
                onKeyDown={(e) => {
                  if (!p && !busy && e.target === e.currentTarget && (e.key === 'Delete' || e.key === 'Backspace')) {
                    e.preventDefault()
                    removeRow(r.key)
                  }
                }}
              >
                <div className="uf-row-main">
                  <i className="bi bi-folder-fill uf-folder" aria-hidden="true" />
                  <strong className="uf-name" title={r.name} aria-label={r.name}>
                    {r.name}
                  </strong>
                  <span className="uf-count">{r.files.length.toLocaleString('en-IN')} photos</span>
                  {r.existing && (
                    <span className="uf-existing" data-testid="adds-to-existing" title="This folder is already in the event: these photos are added to it">
                      {r.existing.uploaded ? `${r.existing.uploaded.toLocaleString('en-IN')} already uploaded` : 'Adds to existing folder'}
                    </span>
                  )}
                  {p ? (
                    <span className={`uf-progress-text${p.done === r.files.length ? ' ok' : ''}`}>
                      {p.done === r.files.length ? <i className="bi bi-check-circle-fill" /> : null} {p.done}/{r.files.length}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="uf-toggle"
                      onClick={() => setOpenRow((k) => (k === r.key ? null : r.key))}
                      disabled={busy}
                      aria-expanded={openRow === r.key}
                      aria-label={`Show photos in ${r.name}`}
                    >
                      <i className={`bi bi-chevron-${openRow === r.key ? 'up' : 'down'}`} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {!p && <RemoveX name={r.name} onRemove={() => removeRow(r.key)} disabled={busy} />}
                {!p && openRow !== r.key && (
                  <div className="uf-strip" aria-hidden="true">
                    {r.files.slice(0, 6).map((f) => (
                      <Thumb key={`${relativePathOf(f)}|${f.size}`} file={f} />
                    ))}
                    {r.files.length > 6 && <span className="uf-more">+{(r.files.length - 6).toLocaleString('en-IN')}</span>}
                  </div>
                )}
                {!p && openRow === r.key && <PhotoGrid row={r} busy={busy} onRemove={(f) => removePhoto(r.key, f)} />}
                {p && (
                  <div className="uf-track" role="progressbar" aria-valuenow={p.done} aria-valuemin={0} aria-valuemax={r.files.length} aria-label={`${r.name} upload`}>
                    <span style={{ width: `${(p.done / Math.max(1, r.files.length)) * 100}%` }} />
                  </div>
                )}
                {p && p.failed.length > 0 && (
                  <ul className="uf-failed">
                    {p.failed.slice(0, 5).map((f) => (
                      <li key={f.name}>
                        <i className="bi bi-exclamation-circle" /> {f.name}: {f.error}
                      </li>
                    ))}
                    {p.failed.length > 5 && <li>…and {p.failed.length - 5} more</li>}
                  </ul>
                )}
              </div>
            )
          })}
        </div>

        {rows.length > 0 && !busy && !finished && (
          <p className="uf-summary" data-testid="upload-estimate">
            <i className="bi bi-cloud-arrow-up" aria-hidden="true" /> {photoCount.toLocaleString('en-IN')} photos · about {formatBytes(photoCount * ONLINE_BYTES_PER_PHOTO)} online (originals{' '}
            {formatBytes(originalBytes)} stay on this computer)
          </p>
        )}
        {!busy && !finished && faceQ.data && guestCount > 0 && (
          <label className="uf-hint rm-check" data-testid="find-guests">
            <input type="checkbox" checked={findGuests} onChange={(e) => setFindGuests(e.target.checked)} />
            <span>
              Find registered guests while uploading ({guestCount.toLocaleString('en-IN')} registered). Faces are read from your original photos on this computer; keep this page open.
            </span>
          </label>
        )}
        {!busy && !finished && faceQ.data && guestCount > 0 && findGuests && <EngineToggle />}
        <p className="uf-hint">
          <i className="bi bi-info-circle" /> Each subfolder becomes an album. Picking a folder that’s already in this event adds only the photos not uploaded yet, so nothing is uploaded twice.
        </p>
        <p className="uf-hint uf-mode" data-testid="upload-mode">
          <i className="bi bi-shield-lock" /> {ORIGINALS_REMINDER}
        </p>
        <div className="uf-foot">
          <button type="button" className="uf-pill ghost" onClick={close} disabled={busy}>
            {finished ? 'Close' : 'Cancel'}
          </button>
          <button type="button" className="uf-pill" onClick={() => void start()} disabled={busy || rows.length === 0} data-testid="start-upload">
            {busy ? <Spinner size={14} /> : <i className={`bi bi-${anyFailed ? 'arrow-clockwise' : 'upload'}`} />} {busy ? `Uploading ${pct}%` : anyFailed ? 'Retry failed' : 'Start Upload'}
          </button>
        </div>
      </Modal>
    </>
  )
}

/** The round X in a card's top-right corner (like closing a browser tab). */
function RemoveX({ name, onRemove, disabled, small }: { name: string; onRemove: () => void; disabled?: boolean; small?: boolean }) {
  return (
    <button
      type="button"
      className={`uf-x${small ? ' sm' : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        onRemove()
      }}
      disabled={disabled}
      aria-label={`Remove ${name}`}
      title={`Remove ${name}`}
    >
      <i className="bi bi-x-lg" aria-hidden="true" />
    </button>
  )
}

/** A small preview of a picked photo, straight from the file (nothing is uploaded). */
function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return
    const u = URL.createObjectURL(file)
    // An object URL is an outside resource made for this file and let go on cleanup, so the state is set here (safe under StrictMode's double run).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  return url ? <img className="uf-thumb" src={url} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="uf-thumb" />
}

const GRID_STEP = 120

/** An opened folder: its photos as thumbnails, each with an X (the Delete key works too). */
function PhotoGrid({ row, busy, onRemove }: { row: FolderRow; busy: boolean; onRemove: (f: File) => void }) {
  const [shown, setShown] = useState(GRID_STEP)
  return (
    <>
      <ul className="uf-grid" aria-label={`Photos in ${row.name}`}>
        {row.files.slice(0, shown).map((f) => (
          <li
            key={`${relativePathOf(f)}|${f.size}`}
            className="uf-photo"
            tabIndex={0}
            onKeyDown={(e) => {
              if (!busy && e.target === e.currentTarget && (e.key === 'Delete' || e.key === 'Backspace')) {
                e.preventDefault()
                onRemove(f)
              }
            }}
          >
            <Thumb file={f} />
            <span className="uf-photo-name" title={f.name}>
              {f.name}
            </span>
            <RemoveX name={f.name} onRemove={() => onRemove(f)} disabled={busy} small />
          </li>
        ))}
      </ul>
      {row.files.length > shown && (
        <button type="button" className="uf-clear" onClick={() => setShown((n) => n + GRID_STEP)}>
          Show {Math.min(GRID_STEP, row.files.length - shown)} more of {row.files.length.toLocaleString('en-IN')}
        </button>
      )}
    </>
  )
}
