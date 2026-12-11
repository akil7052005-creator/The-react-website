// "Send photos to all guests": check who gets what, choose the folders with the originals, upload only the
// guests' matched originals, then send each guest their link.

import { faceGuestLabel, type FaceGuestOriginalsDto } from '@weddyzone/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { Modal } from '../Modal'
import { canCopyLocally, type DirEntryHandle } from '../selection/localCopy'
import { ErrorState, Spinner } from '../ui'
import { useFaceActions } from './faceApi'
import { peopleBase } from './reading'
import { findInFolder, photosOf, uploadOriginals, type FoundOriginal, type SendGuest } from './sendOriginals'

const nf = new Intl.NumberFormat('en-IN')
const photoCount = (n: number) => `${nf.format(n)} photo${n === 1 ? '' : 's'}`
const guestCount = (n: number) => `${nf.format(n)} guest${n === 1 ? '' : 's'}`
const originalCount = (n: number) => `${nf.format(n)} original${n === 1 ? '' : 's'}`
const sizeOf = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${nf.format(Math.max(1, Math.round(bytes / 1024 ** 2)))} MB`)
const message = (e: unknown, fallback: string) => (isApiError(e) || e instanceof Error ? e.message : fallback)

const TITLES = { check: 'Check who gets what', folders: 'Choose the folders with the originals', upload: 'Uploading the originals', send: 'Send to each guest' }

type Picker = { showDirectoryPicker: (o: { mode: 'read' }) => Promise<DirEntryHandle> }

export function SendOriginalsModal({ projectId, onClose, onChanged }: { projectId: string; onClose: () => void; onChanged: () => void }) {
  const base = peopleBase(projectId)
  const q = useQuery({ queryKey: ['face', 'send', projectId], queryFn: () => api.get<FaceGuestOriginalsDto>(`${base}/originals`), staleTime: 0, gcTime: 0 })
  const { reviewed, send } = useFaceActions(projectId)
  const [step, setStep] = useState<keyof typeof TITLES>('check')
  const [skipped, setSkipped] = useState<string[]>([])
  const [folders, setFolders] = useState<string[]>([])
  /** photo id → its original. */
  const [found, setFound] = useState(() => new Map<string, FoundOriginal>())
  const [looking, setLooking] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [left, setLeft] = useState(0)
  const [sending, setSending] = useState('')
  const [sentNow, setSentNow] = useState<string[]>([])
  const stop = useRef(false)

  // Closing the page stops the upload; what is uploaded stays.
  useEffect(() => {
    if (step !== 'upload') return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      stop.current = true
    }
  }, [step])

  const guests = q.data?.guests ?? []
  const chosen = guests.filter((g) => !skipped.includes(g.guestId))
  const photos = photosOf(chosen)
  const toUpload = photos.filter((p) => !p.uploaded && found.has(p.photoId))
  const missing = photos.filter((p) => !p.uploaded && !found.has(p.photoId))
  const bytes = toUpload.reduce((total, p) => total + found.get(p.photoId)!.size, 0)

  const remove = async (g: SendGuest, photoId: string) => {
    try {
      await api.delete(`${base}/${g.guestId}/photos/${photoId}`)
      await q.refetch()
      onChanged()
    } catch (e) {
      toast.error(message(e, 'Could not remove the photo'))
    }
  }

  const addFolder = async () => {
    let dir: DirEntryHandle
    try {
      dir = await (window as unknown as Picker).showDirectoryPicker({ mode: 'read' })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error('The browser could not open that folder.')
      return
    }
    setLooking(true)
    try {
      const more = await findInFolder(dir, missing)
      setFound((all) => new Map([...all, ...more]))
      setFolders((list) => [...list, dir.name])
    } catch (e) {
      toast.error(message(e, 'Could not read the folder'))
    } finally {
      setLooking(false)
    }
  }

  const upload = async () => {
    if (!toUpload.length) return setStep('send')
    stop.current = false
    setProgress({ done: 0, total: toUpload.length })
    setStep('upload')
    const list = toUpload.map((p) => ({ photoId: p.photoId, handle: found.get(p.photoId)!.handle }))
    const result = await uploadOriginals(projectId, list, (done) => setProgress({ done, total: list.length }), () => stop.current)
    await q.refetch()
    setLeft(result.skipped + result.failed)
    if (result.error) toast.error(result.error)
    // Stopped or refused: back to the folders, where pressing Upload carries on with the rest.
    setStep(result.error || stop.current ? 'folders' : 'send')
  }

  const sendTo = async (g: SendGuest) => {
    // The window opens during the click, so the browser doesn't block it.
    const w = window.open('', '_blank')
    setSending(g.guestId)
    try {
      if (g.status !== 'REVIEWED' && g.status !== 'SENT') await reviewed.mutateAsync(g.guestId)
      const r = await send.mutateAsync({ guestId: g.guestId, kind: 'photos' })
      if (w) w.location.href = r.link
      else window.location.assign(r.link)
      setSentNow((list) => [...list, g.guestId])
      await q.refetch()
      onChanged()
    } catch (e) {
      w?.close()
      toast.error(message(e, 'Could not send'))
    } finally {
      setSending('')
    }
  }

  const footer =
    step === 'check' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!photos.length} onClick={() => setStep('folders')}>
          Continue with {guestCount(chosen.length)}
        </button>
      </>
    ) : step === 'folders' ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setStep('check')}>
          Back
        </button>
        <button type="button" className="btn btn-primary" disabled={looking || (!toUpload.length && missing.length === photos.length)} onClick={() => void upload()}>
          {toUpload.length ? `Upload ${originalCount(toUpload.length)}` : 'Continue to send'}
        </button>
      </>
    ) : step === 'upload' ? (
      <button type="button" className="btn btn-ghost" onClick={() => (stop.current = true)}>
        Stop
      </button>
    ) : (
      <button type="button" className="btn btn-primary" onClick={onClose}>
        Done
      </button>
    )

  return (
    <Modal open size="lg" icon="send" title="Send photos to all guests" subtitle={TITLES[step]} busy={step === 'upload'} onClose={onClose} footer={q.data ? footer : undefined}>
      {q.isPending ? (
        <Spinner label="Loading" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : step === 'check' ? (
        <div className="stack" data-testid="send-check">
          {guests.length === 0 ? (
            <p className="muted">No guest has a matched photo yet. Press Find guests first.</p>
          ) : (
            <p className="muted">Look through each guest’s photos: remove any that isn’t them, or untick the guest. Guests with no matched photo are not listed.</p>
          )}
          {guests.map((g) => (
            <section key={g.guestId} className="fs-guest" aria-label={g.name}>
              <label className="rm-check">
                <input type="checkbox" checked={!skipped.includes(g.guestId)} onChange={(e) => setSkipped((list) => (e.target.checked ? list.filter((id) => id !== g.guestId) : [...list, g.guestId]))} />
                <span>
                  <strong>{faceGuestLabel(g)}</strong>{' '}
                  <small className="muted">
                    {photoCount(g.photos.length)}
                    {g.doubtful ? ` · ${nf.format(g.doubtful)} more in “please check” (not sent)` : ''}
                    {g.status === 'SENT' ? ' · sent before' : ''}
                  </small>
                </span>
              </label>
              <div className="fs-thumbs">
                {g.photos.map((p) => (
                  <figure key={p.photoId}>
                    <img src={fileUrl(p.thumbUrl)} alt="" loading="lazy" />
                    <button type="button" title="Not this person: remove" aria-label={`Remove this photo from ${g.name}`} onClick={() => void remove(g, p.photoId)}>
                      <i className="bi bi-x" aria-hidden="true" />
                    </button>
                  </figure>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : step === 'folders' ? (
        <div className="stack" data-testid="send-folders">
          <p className="muted">Choose the folder (or folders) on this computer that hold the original photos. Only the guests’ matched photos are uploaded, and they count towards your plan’s storage.</p>
          {!canCopyLocally() && <p className="fg-error">Choosing a folder works in Chrome or Edge on a computer.</p>}
          <div className="fr-person-actions">
            <button type="button" className="btn btn-ghost" disabled={looking || !canCopyLocally()} onClick={() => void addFolder()}>
              <i className="bi bi-folder-plus" aria-hidden="true" /> {folders.length ? 'Add another folder' : 'Choose folder'}
            </button>
            {folders.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={looking}
                onClick={() => {
                  setFolders([])
                  setFound(new Map())
                }}
              >
                Clear
              </button>
            )}
          </div>
          {folders.length > 0 && <p>Chosen: {folders.join(', ')}</p>}
          <p role="status">
            {looking ? (
              'Looking for the originals…'
            ) : (
              <>
                <strong>
                  {nf.format(photos.length - missing.length)} of {photoCount(photos.length)}
                </strong>{' '}
                have their original{toUpload.length ? ` · ${sizeOf(bytes)} to upload` : ''}
              </>
            )}
          </p>
          {!looking && folders.length > 0 && missing.length > 0 && (
            <p className="muted">
              {nf.format(missing.length)} not found: add another folder, or guests get the smaller copy of those. {missing.slice(0, 4).map((p) => p.originalName).join(', ')}
              {missing.length > 4 ? '…' : ''}
            </p>
          )}
        </div>
      ) : step === 'upload' ? (
        <div className="fr-progress" role="status" aria-live="polite">
          <p>
            Uploading {nf.format(Math.min(progress.done + 1, progress.total))} of {originalCount(progress.total)}
          </p>
          <progress max={progress.total || 1} value={progress.done} aria-label="Upload progress" />
          <p className="muted">Keep this page open until it finishes.</p>
        </div>
      ) : (
        <div className="stack" data-testid="send-list">
          <p className="muted">Press Send for each guest: WhatsApp opens with their number and link ready. Each send uses 1 credit.</p>
          {left > 0 && <p className="muted">{originalCount(left)} could not be uploaded (a RAW or very large file, or a failed upload): guests get the smaller copy of those.</p>}
          {chosen.map((g) => {
            const full = g.photos.filter((p) => p.uploaded).length
            const done = sentNow.includes(g.guestId)
            return (
              <div key={g.guestId} className="fs-row">
                <div>
                  <strong>{faceGuestLabel(g)}</strong>
                  <small className="muted">
                    {photoCount(g.photos.length)} · {nf.format(full)} in original quality · {g.phone}
                  </small>
                </div>
                <button type="button" className={`btn ${done ? 'btn-ghost' : 'btn-primary'}`} disabled={Boolean(sending)} onClick={() => void sendTo(g)}>
                  <i className={`bi bi-${done ? 'check2' : 'whatsapp'}`} aria-hidden="true" /> {done ? 'Sent · send again' : g.status === 'SENT' ? 'Send again' : 'Send'}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
