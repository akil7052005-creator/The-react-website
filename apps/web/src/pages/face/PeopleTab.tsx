import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { faceGuestLabel, type FaceCoverDto, type FaceEventDto, type FaceGuestOriginalsDto, type FaceGuestPhotosDto, type FacePeopleDto, type FacePeopleGuestDto } from '@weddyzone/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { EngineToggle } from '../../components/face/accurate/EngineToggle'
import { scanAccurate } from '../../components/face/accurate/peopleRun'
import { getEngine, useFaceEngine } from '../../components/face/accurate/pref'
import { loadFaceEngine, fetchPicture } from '../../components/face/engine'
import { faceKeys, useFaceActions } from '../../components/face/faceApi'
import { PhotoZoom } from '../../components/face/PhotoZoom'
import { copyGuestOriginals, findOriginals } from '../../components/face/originals'
import { createRun, lookAgain, peopleBase, readNewSelfies, readPhoto } from '../../components/face/reading'
import { secondCheck } from '../../components/face/secondCheck'
import { SendOriginalsModal } from '../../components/face/SendOriginalsModal'
import { allowSaving, canCopyLocally, PermissionNeeded, pickOriginalsFolder, type DirEntryHandle, type FileEntryHandle } from '../../components/selection/localCopy'
import { useConfirm } from '../../components/Modal'
import { Card, EmptyState, ErrorState, Spinner } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { GuestStatus } from './GuestTabs'

// The People page: one circle for each guest who registered, numbered in that order, with a second
// "please check" circle for photos that only might be them. Nobody else gets a circle.

const nf = new Intl.NumberFormat('en-IN')
const message = (e: unknown, fallback: string) => (isApiError(e) || e instanceof Error ? e.message : fallback)
const peopleKey = (id: string) => ['face', 'people', id] as const
const count = (n: number) => `${nf.format(n)} photo${n === 1 ? '' : 's'}`
const CHECK = ':check'
/** Stop after this many photos in a row fail (no internet, signed out). */
const MAX_FAILS = 5

/** The guest's face, cut out of one of their photos; until there is one, the photo they registered with. */
function FaceCircle({ cover, selfieUrl }: { cover: FaceCoverDto | null; selfieUrl: string }) {
  if (!cover) {
    return (
      <span className="fr-face">
        <img src={fileUrl(selfieUrl)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', left: 0, top: 0 }} />
      </span>
    )
  }
  const [x, y, w, h, aspect] = cover.box
  // In units of the photo's width.
  const side = Math.max(w, h / aspect) * 1.5
  const left = x + w / 2 - side / 2
  const top = (y + h / 2) / aspect - side / 2
  return (
    <span className="fr-face">
      <img src={fileUrl(cover.thumbUrl)} alt="" loading="lazy" style={{ width: `${100 / side}%`, left: `${(-left / side) * 100}%`, top: `${(-top / side) * 100}%` }} />
    </span>
  )
}

/** The folder picker, from a click. Null when it was closed or saving isn't allowed. */
async function pickFolder(): Promise<DirEntryHandle | null> {
  try {
    const picked = await pickOriginalsFolder()
    if (picked.writable || (await allowSaving(picked.dir))) return picked.dir
    toast.error('Allow “Edit files” so the folders can be saved. Please try again.')
  } catch (e) {
    if (!(e instanceof PermissionNeeded)) toast.error(message(e, 'Could not open the folder'))
    else if (e.reason === 'denied') toast.error('The browser is blocking the folder. Allow “File editing” for this site, then try again.')
  }
  return null
}

/** Copies originals into a folder per guest (all guests, or one). */
function useCopyOriginals(projectId: string) {
  const [copying, setCopying] = useState<string | null>(null)
  const copy = async (guestId?: string) => {
    const dir = await pickFolder()
    if (!dir) return
    setCopying('Finding the originals…')
    try {
      const data = await api.get<FaceGuestOriginalsDto>(`${peopleBase(projectId)}/originals`)
      const only = guestId ? { ...data, guests: data.guests.filter((g) => g.guestId === guestId) } : data
      if (!only.guests.length) return void toast.error('There are no sure photos to copy yet')
      const r = await copyGuestOriginals(dir, only, (done, total) => setCopying(`Copying ${nf.format(done)} of ${nf.format(total)}`))
      if (r.copied) toast.success(`${count(r.copied)} copied into “${r.folder}”`, { duration: 15_000 })
      if (r.missing.length) toast.error(`${nf.format(r.missing.length)} not found in that folder`, { description: r.missing.slice(0, 5).join(', '), duration: 15_000 })
    } catch (e) {
      toast.error(message(e, 'Could not copy the originals'))
    } finally {
      setCopying(null)
    }
  }
  return { copying, copy }
}

interface Progress {
  text: string
  done: number
  total: number
}

/** Reads the new guest photos, then (when asked) the photos still to be read, in this browser tab. */
function useScanner(projectId: string) {
  const qc = useQueryClient()
  const [progress, setProgress] = useState<Progress | null>(null)
  const stop = useRef(false)
  const busy = useRef(false)

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: peopleKey(projectId) })
    void qc.invalidateQueries({ queryKey: faceKeys.event(projectId) })
    void qc.invalidateQueries({ queryKey: ['face', 'guests', projectId] })
    void qc.invalidateQueries({ queryKey: ['face', 'review', projectId] })
  }, [qc, projectId])

  // Leaving the page or the tab stops the reading; what was read is already saved.
  useEffect(() => {
    stop.current = false
    return () => {
      stop.current = true
    }
  }, [])
  useEffect(() => {
    if (!progress) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [progress])

  /**
   * `originals`: the folder on this computer to read from instead of the smaller stored copies.
   * `again`: only the second step (the Look again button): every photo is read again, not only the new ones.
   * Find guests (not `again`) reads the new photos once, then looks again with the faces it kept.
   */
  const run = useCallback(
    async (photos: boolean, originals?: DirEntryHandle, again = false) => {
      if (busy.current) return
      busy.current = true
      stop.current = false
      try {
        // The Accurate engine (beta) reads and compares on this computer; it has its own run.
        if (getEngine() === 'accurate') {
          if (photos) await scanAccurate({ projectId, again, originals, progress: (text, done = 0, total = 0) => setProgress({ text, done, total }), stopped: () => stop.current, refresh })
          return
        }
        setProgress({ text: 'Getting the face finder ready…', done: 0, total: 0 })
        await loadFaceEngine()
        const first = await api.get<FacePeopleDto>(peopleBase(projectId))
        const selfiesFailed = await readNewSelfies(projectId, first.selfies, (i, n) => setProgress({ text: `Reading guest photo ${i + 1} of ${n}`, done: i, total: n }))
        if (!photos) return

        const data = await api.get<FacePeopleDto>(again ? `${peopleBase(projectId)}?all=1` : peopleBase(projectId))
        if (data.guests.every((g) => g.selfieUnclear)) return void toast.error('No guest has a clear photo yet, so nothing can be matched. Ask them to register again with a clear photo.')
        if (!data.pending.length) return void toast.success('No new photos to read')
        const looked = createRun(again)
        let found = new Map<string, FileEntryHandle>()
        if (originals) {
          setProgress({ text: 'Finding the originals…', done: 0, total: 0 })
          found = await findOriginals(originals, data.pending)
          if (found.size < data.pending.length) toast.info(`${nf.format(data.pending.length - found.size)} originals not found: their stored copies are read instead.`)
        }
        let failed = 0
        let row = 0
        let lastRefresh = Date.now()
        // The next stored copy is downloaded while this one is read.
        let ahead: { url: string; picture: Promise<Blob> } | null = null
        const download = (url: string) => {
          const picture = fetchPicture(url)
          picture.catch(() => undefined)
          return { url, picture }
        }
        for (const [i, p] of data.pending.entries()) {
          if (stop.current) break
          setProgress({
            text: again ? `Looking again for missed photos… ${nf.format(i + 1)} of ${nf.format(data.pending.length)}` : `Reading photo ${nf.format(i + 1)} of ${nf.format(data.pending.length)}`,
            done: i,
            total: data.pending.length,
          })
          try {
            const handle = found.get(p.photoId)
            const mine = ahead?.url === p.url ? ahead : null
            const next = data.pending[i + 1]
            ahead = next && !found.has(next.photoId) ? download(next.url) : null
            const stored = () => (mine?.picture ?? fetchPicture(p.url)).then((b) => readPhoto(projectId, p.photoId, b, looked))
            // An original the browser can't open (RAW, HEIC) falls back to the stored copy.
            if (handle) await handle.getFile().then((f) => readPhoto(projectId, p.photoId, f, looked)).catch(stored)
            else await stored()
            row = 0
          } catch (e) {
            failed++
            if (++row >= MAX_FAILS) throw e
          }
          if (Date.now() - lastRefresh > 8000) {
            lastRefresh = Date.now()
            refresh()
          }
        }
        // The faces nobody took are looked at once more, the strong way, from what was kept: no photo is opened twice.
        if (!stop.current) {
          looked.again = true
          const text = again ? 'Looking again for missed photos' : 'Checking the photos once more with the guests found'
          await lookAgain(projectId, looked, (i, n) => setProgress({ text: `${text}: ${nf.format(i + 1)} of ${nf.format(n)}`, done: i, total: n }), () => stop.current, !again)
        }
        const { byLook } = looked
        let added = looked.added
        failed += selfiesFailed
        // AuraFace's second opinion on the "please check" photos. If it can't run here, they stay for the studio.
        if (!stop.current) {
          setProgress({ text: 'Getting the second face check ready (about 80 MB the first time)…', done: 0, total: 0 })
          added += await secondCheck(projectId, (i, n) => setProgress({ text: `Double-checking matches: ${nf.format(i + 1)} of ${nf.format(n)}`, done: i, total: n }), () => stop.current).catch(() => {
            toast.info('The second face check could not run on this computer.')
            return 0
          })
        }
        if (failed) toast.error(`${failed} could not be read. Press Find guests to try them again.`)
        else if (stop.current) toast.success('Stopped. What was read is saved.')
        else {
          const guess = byLook ? ` ${count(byLook)} found only by what the guest wears: please check ${byLook === 1 ? 'it' : 'them'}.` : ''
          const missed = looked.missed.size
          const text = (added ? `${count(added)} more found for your guests.` : 'No more photos found.') + guess
          // Photos the second look could not finish are said out loud, not left looking like "nothing more to find".
          if (missed) toast.warning(`${text} ${count(missed)} could not be checked the second time: press Look again once more.`)
          else toast.success(text)
        }
      } catch (e) {
        toast.error(message(e, 'Could not read the photos'))
      } finally {
        busy.current = false
        setProgress(null)
        refresh()
      }
    },
    [projectId, refresh],
  )

  return { progress, run, stop: () => (stop.current = true), refresh }
}

function Guest({ event, guestId, check, onPick, onReview, refresh }: { event: FaceEventDto; guestId: string; check: boolean; onPick: (id: string) => void; onReview: (guestId: string) => void; refresh: () => void }) {
  const base = `${peopleBase(event.projectId)}/${guestId}`
  const qc = useQueryClient()
  const key = [...peopleKey(event.projectId), guestId]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<FaceGuestPhotosDto>(base) })
  const { reviewed, send } = useFaceActions(event.projectId)
  const originals = useCopyOriginals(event.projectId)
  const confirm = useConfirm()
  /** The photo being looked at closely (its place in the photos shown). */
  const [zoom, setZoom] = useState<number | null>(null)
  const change = useMutation({
    mutationFn: (fn: () => Promise<FaceGuestPhotosDto>) => fn(),
    onSuccess: (d) => {
      qc.setQueryData(key, d)
      refresh()
    },
    onError: (e) => toast.error(message(e, 'Could not save')),
  })

  if (q.isPending) return <Spinner label="Loading" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const { guest: g, photos } = q.data
  const sent = g.status === 'SENT'
  const shown = photos.filter((p) => p.doubtful === check)
  const remove = (photoId: string) => change.mutate(() => api.delete(`${base}/photos/${photoId}`))
  /**
   * "Yes to all": every photo listed to check is theirs, after one question. Photos found only by clothes and hair are
   * left out: those are looked at one by one.
   */
  const byFace = shown.filter((p) => p.basis !== 'look').map((p) => p.photoId)
  const confirmAll = () => {
    const ids = byFace
    const left = shown.length - ids.length
    void confirm({
      title: `Say yes to ${count(ids.length)} for ${g.name}?`,
      message: `Only do this if every one of them is ${g.name}: take the wrong ones off with their ✕ first. They join ${g.name}’s photos and are sent with them.${left ? ` ${count(left)} marked “Possible match” stay here to be checked one by one.` : ''}`,
      confirmLabel: 'Yes to all',
      icon: 'check2-all',
      onConfirm: async () => {
        await change.mutateAsync(async () => {
          let latest: FaceGuestPhotosDto | undefined
          for (let i = 0; i < ids.length; i += 500) latest = await api.post<FaceGuestPhotosDto>(`${base}/confirm`, { photoIds: ids.slice(i, i + 500) })
          return latest as FaceGuestPhotosDto
        })
        toast.success(`${count(ids.length)} added to ${g.name}. Press “Look again for missed photos” to find more of them.`, { duration: 10_000 })
      },
    })
  }
  /** "Delete all": every photo listed to check is "Not this person", after one question (it cannot be undone for these photos). */
  const rejectAll = () => {
    const ids = shown.map((p) => p.photoId)
    void confirm({
      title: `Reject all ${nf.format(ids.length)} photo${ids.length === 1 ? '' : 's'} for ${g.name}?`,
      message: `They are taken off ${g.name}’s photos, are not sent, and stay off when photos are read again.`,
      confirmLabel: 'Reject all',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        await change.mutateAsync(async () => {
          let latest: FaceGuestPhotosDto | undefined
          for (let i = 0; i < ids.length; i += 500) latest = await api.post<FaceGuestPhotosDto>(`${base}/reject`, { photoIds: ids.slice(i, i + 500) })
          return latest as FaceGuestPhotosDto
        })
        toast.success(`${nf.format(ids.length)} photo${ids.length === 1 ? '' : 's'} rejected`)
      },
    })
  }

  // The studio has these photos on screen: Send marks them reviewed, then sends. The window is opened
  // during the click, so the browser doesn't block it.
  const sendNow = async () => {
    const w = window.open('', '_blank')
    try {
      if (g.status !== 'REVIEWED' && !sent) await reviewed.mutateAsync(g.guestId)
      const r = await send.mutateAsync({ guestId: g.guestId, kind: 'photos' })
      if (w) w.location.href = r.link
      else window.location.href = r.link
      toast.success(`Sent to ${g.name} · 1 credit`)
      refresh()
    } catch (e) {
      w?.close()
      toast.error(message(e, 'Could not send'))
    }
  }

  return (
    <div className="stack">
      <button type="button" className="btn btn-ghost fr-back-btn" onClick={() => onPick('')}>
        <i className="bi bi-arrow-left" aria-hidden="true" /> All guests
      </button>
      <Card>
        <div className="fr-person-head">
          <FaceCircle cover={check ? g.doubtfulCover : null} selfieUrl={g.selfieUrl} />
          <div>
            <h2>
              {faceGuestLabel(g)}
              {check ? ' – please check' : ''}
            </h2>
            <p className="muted">
              {g.phone.replace(/^\+91/, '+91 ')} · {count(g.photos)}
              {g.doubtful ? ` · ${nf.format(g.doubtful)} to check` : ''} <GuestStatus s={g.status} />
              {check && byFace.length > 0 && (
                <button type="button" className="btn btn-primary btn-sm fr-yes-all" title={`All ${nf.format(byFace.length)} of these are ${g.name}`} disabled={change.isPending} onClick={confirmAll}>
                  <i className="bi bi-check2-all" aria-hidden="true" /> Yes to all
                </button>
              )}
              {check && shown.length > 0 && (
                <button type="button" className="btn btn-ghost btn-sm fr-delete-all" title={`Reject all ${nf.format(shown.length)} photos to check`} disabled={change.isPending} onClick={rejectAll}>
                  <i className="bi bi-trash" aria-hidden="true" /> Delete all
                </button>
              )}
            </p>
          </div>
          <img className="fr-selfie-small" src={fileUrl(g.selfieUrl)} alt={`${g.name}’s registration photo`} />
        </div>
        {check ? (
          <>
            <p className="muted">
              These might be {g.name}. They are not sent until you say yes. A photo marked “Possible match” was found only by the colours of their clothes and hair, because their face was not clear: look at it carefully.
            </p>
            <div className="fr-person-actions">
              <button type="button" className="btn btn-ghost" onClick={() => onPick(g.guestId)}>
                Back to {g.name}’s photos
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="fr-person-actions">
              <button type="button" className="btn btn-primary" disabled={!g.photos || send.isPending || reviewed.isPending} onClick={() => void sendNow()}>
                <i className="bi bi-whatsapp" aria-hidden="true" /> {sent ? 'Send again' : 'Send'}
              </button>
              {canCopyLocally() && (
                <button type="button" className="btn btn-ghost" disabled={!g.photos || Boolean(originals.copying)} onClick={() => void originals.copy(g.guestId)}>
                  <i className="bi bi-folder-plus" aria-hidden="true" /> Copy originals to a folder
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => onReview(g.guestId)}>
                <i className="bi bi-plus-lg" aria-hidden="true" /> Add missed photos
              </button>
              <a className="btn btn-ghost" href={fileUrl(`/api/v1${base}/zip`)}>
                <i className="bi bi-download" aria-hidden="true" /> Download copies
              </a>
              {g.doubtful > 0 && (
                <button type="button" className="btn btn-ghost" onClick={() => onPick(`${g.guestId}${CHECK}`)}>
                  <i className="bi bi-question-circle" aria-hidden="true" /> Check {count(g.doubtful)}
                </button>
              )}
            </div>
            {originals.copying && (
              <p className="muted" role="status">
                {originals.copying}
              </p>
            )}
            <p className="muted fr-note">
              Send opens WhatsApp with the gallery link (1 credit). For full quality, copy the originals, then in that chat press 📎 → Document and choose the photos in {g.name}’s folder.
            </p>
          </>
        )}
      </Card>
      <section aria-label={check ? `Photos to check for ${g.name}` : `Photos of ${g.name}`}>
        {shown.length === 0 ? (
          <p className="muted">{check ? 'Nothing left to check.' : 'No sure photos yet.'}</p>
        ) : (
          <div className="fr-photo-grid whole">
            {shown.map((ph, i) => (
              <figure key={ph.photoId} className="fr-photo">
                <img src={fileUrl(ph.thumbUrl)} alt="" loading="lazy" title="Double-click to see it larger" onDoubleClick={() => setZoom(i)} />
                {ph.basis === 'look' && ph.doubtful ? (
                  <span className="fr-photo-tag look" data-testid="match-possible" title="Found by the colours of their clothes and hair, not by their face. Check it carefully.">
                    Possible match · clothes &amp; hair
                  </span>
                ) : ph.again && !ph.doubtful ? (
                  <span className="fr-photo-tag" data-testid="match-confirmed" title="Found by Look again, by their face.">
                    Confirmed match · face
                  </span>
                ) : null}
                <button type="button" className="fr-photo-zoom" title="See it larger" aria-label="View larger" onClick={() => setZoom(i)}>
                  <i className="bi bi-zoom-in" aria-hidden="true" />
                </button>
                {check && (
                  <figcaption className="fr-ask">
                    <button type="button" className="btn btn-primary btn-sm" disabled={change.isPending} onClick={() => change.mutate(() => api.post(`${base}/confirm`, { photoIds: [ph.photoId] }))}>
                      Yes
                    </button>
                  </figcaption>
                )}
                {/* "Not this person": the X in the top-right corner, opposite the zoom icon, in both views. */}
                <button type="button" className="fr-photo-x" title="Not this person" aria-label={check ? 'Not this person' : 'Remove this photo (not this person)'} disabled={change.isPending} onClick={() => remove(ph.photoId)}>
                  <i className="bi bi-x-lg" aria-hidden="true" />
                </button>
              </figure>
            ))}
          </div>
        )}
      </section>
      {zoom !== null && shown[zoom] && (
        <PhotoZoom
          key={shown[zoom].photoId}
          photos={shown.map((p) => ({ url: p.url || p.thumbUrl, thumbUrl: p.thumbUrl }))}
          index={zoom}
          label={`${g.name}: photo ${zoom + 1} of ${shown.length}`}
          onIndex={setZoom}
          onClose={() => setZoom(null)}
        />
      )}
    </div>
  )
}

/** A guest's circle, and after it their "please check" circle when there is one. */
function Circles({ g, onPick }: { g: FacePeopleGuestDto; onPick: (id: string) => void }) {
  return (
    <>
      <button type="button" className="fr-person" onClick={() => onPick(g.guestId)}>
        {/* A guest's own circle always shows the photo they registered with. */}
        <FaceCircle cover={null} selfieUrl={g.selfieUrl} />
        <strong>{faceGuestLabel(g)}</strong>
        <span>{count(g.photos)}</span>
        {g.selfieUnclear ? <span className="fr-unclear">Their photo isn’t clear</span> : <GuestStatus s={g.status} />}
      </button>
      {g.doubtful > 0 && (
        <button type="button" className="fr-person doubt" onClick={() => onPick(`${g.guestId}${CHECK}`)}>
          <FaceCircle cover={g.doubtfulCover} selfieUrl={g.selfieUrl} />
          <strong>{faceGuestLabel(g)} – please check</strong>
          <span>{count(g.doubtful)}</span>
        </button>
      )}
    </>
  )
}

export function PeopleTab({ event, personId, onPick, onReview }: { event: FaceEventDto; personId: string | null; onPick: (id: string) => void; onReview: (guestId: string) => void }) {
  const { save } = useFaceActions(event.projectId)
  const scanner = useScanner(event.projectId)
  const engine = useFaceEngine()
  const originals = useCopyOriginals(event.projectId)
  const q = useQuery({ queryKey: peopleKey(event.projectId), queryFn: () => api.get<FacePeopleDto>(peopleBase(event.projectId)) })
  const [folders, setFolders] = useState<string[]>(event.setup.scanFolderIds)
  const [useOriginals, setUseOriginals] = useState(false)
  const [sending, setSending] = useState(false)
  const dirty = folders.slice().sort().join() !== event.setup.scanFolderIds.slice().sort().join()
  const data = q.data
  const { run, progress } = scanner

  // The photos of guests who registered since the last visit are read when the page is opened.
  const newSelfies = Boolean(data?.selfies.length)
  const ran = useRef(false)
  useEffect(() => {
    if (!newSelfies || ran.current) return
    ran.current = true
    void run(false)
  }, [newSelfies, run])

  const findGuests = async (again = false) => {
    // The folder picker must open straight from the click, before anything else.
    const dir = useOriginals ? await pickFolder() : undefined
    if (dir === null) return
    try {
      if (dirty) await save.mutateAsync({ ...event.setup, scanFolderIds: folders })
    } catch (e) {
      toast.error(message(e, 'Could not save the folder choice'))
      return
    }
    await run(true, dir, again)
  }

  if (q.isPending) return <Spinner label="Loading" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const [guestId, check] = personId ? [personId.replace(CHECK, ''), personId.endsWith(CHECK)] : [null, false]
  if (guestId) return <Guest key={personId} event={event} guestId={guestId} check={check} onPick={onPick} onReview={onReview} refresh={scanner.refresh} />
  const guests = data!.guests

  return (
    <div className="stack">
      <Card title="Find guests">
        <p className="muted">Choose the photo folders of this event, then press Find guests. Only guests who registered are looked for; photos are only read, never changed.</p>
        {event.folders.length === 0 ? (
          <p className="muted">This event has no photo folders yet.</p>
        ) : (
          <div className="fr-folders">
            {event.folders.map((f) => (
              <label key={f.id} className="rm-check">
                <input type="checkbox" disabled={Boolean(progress)} checked={folders.includes(f.id)} onChange={(e) => setFolders((l) => (e.target.checked ? [...l, f.id] : l.filter((x) => x !== f.id)))} />
                <span>
                  {f.name} <small className="muted">({nf.format(f.photos)} photos)</small>
                </span>
              </label>
            ))}
          </div>
        )}
        {canCopyLocally() && (
          <label className="rm-check">
            <input type="checkbox" disabled={Boolean(progress)} checked={useOriginals} onChange={(e) => setUseOriginals(e.target.checked)} />
            <span>Read from the original photos on this computer (clearer). You’ll choose their folder.</span>
          </label>
        )}
        <EngineToggle disabled={Boolean(progress)} />
        {progress ? (
          <div className="fr-progress" role="status" aria-live="polite">
            <p>{progress.text}</p>
            <progress max={progress.total || 1} value={progress.total ? progress.done : undefined} aria-label="Progress" />
            <p className="muted">Keep this page open and on this tab until it finishes. What is read is saved as it goes.</p>
            <button type="button" className="btn btn-ghost" onClick={scanner.stop}>
              Stop
            </button>
          </div>
        ) : (
          <div className="fr-person-actions">
            <button type="button" className="btn btn-primary" disabled={!folders.length || !guests.length || save.isPending} onClick={() => void findGuests()}>
              <i className="bi bi-person-bounding-box" aria-hidden="true" /> Find guests
            </button>
            {data!.scanned > 0 && (
              <button type="button" className="btn btn-ghost" disabled={!folders.length || !guests.length || save.isPending} onClick={() => void findGuests(true)}>
                <i className="bi bi-arrow-repeat" aria-hidden="true" /> Look again for missed photos
              </button>
            )}
          </div>
        )}
        {!progress && data!.scanned > 0 && (
          <p className="muted">
            {engine === 'accurate'
              ? 'Look again goes over every photo once more. It learns what each guest looks like from their sure photos and the ones you said “Yes” to, to find the ones that were missed, and it remembers the faces you said “Not this person” to, so look-alikes of them stay out.'
              : 'Look again reads every photo once more. It uses all of each guest’s found photos, by their faces and by the colours of their clothes and hair, to find the ones that were missed, and checks the less certain matches again.'}
          </p>
        )}
      </Card>
      <Card title={`Registered guests (${nf.format(guests.length)})`}>
        <p className="muted" data-testid="face-people-summary">
          {nf.format(data!.scanned)} photos read · {nf.format(data!.pending.length)} still to read
        </p>
        {guests.length === 0 ? (
          <EmptyState icon="people" title="No guests yet" text="Share the QR from QR & Setup. Each guest who registers appears here." />
        ) : (
          <>
            {guests.some((g) => g.photos > 0) && (
              <div className="fr-person-actions fs-actions">
                <button type="button" className="btn btn-primary" disabled={Boolean(progress)} onClick={() => setSending(true)}>
                  <i className="bi bi-send" aria-hidden="true" /> Send photos to all guests
                </button>
                {canCopyLocally() && (
                  <button type="button" className="btn btn-ghost" disabled={Boolean(originals.copying)} onClick={() => void originals.copy()}>
                    <i className="bi bi-folder-plus" aria-hidden="true" /> Copy originals for all guests
                  </button>
                )}
                {originals.copying && (
                  <span className="muted" role="status">
                    {originals.copying}
                  </span>
                )}
              </div>
            )}
            <div className="fr-people" data-testid="face-people">
              {guests.map((g) => (
                <Circles key={g.guestId} g={g} onPick={onPick} />
              ))}
            </div>
          </>
        )}
      </Card>
      {sending && <SendOriginalsModal projectId={event.projectId} onClose={() => setSending(false)} onChanged={scanner.refresh} />}
    </div>
  )
}
