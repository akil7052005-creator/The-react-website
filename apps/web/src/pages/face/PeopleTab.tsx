import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { facePersonLabel, type FaceEventDto, type FacePeopleDto, type FacePersonDetailDto, type FacePersonDto } from '@weddyzone/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { findFaces, loadFaceEngine, readSelfie } from '../../components/face/engine'
import { faceKeys, useFaceActions, useFaceGuests } from '../../components/face/faceApi'
import { useConfirm } from '../../components/Modal'
import { Card, EmptyState, ErrorState, Spinner } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { GuestStatus } from './GuestTabs'

const nf = new Intl.NumberFormat('en-IN')
const message = (e: unknown, fallback: string) => (isApiError(e) || e instanceof Error ? e.message : fallback)
const peopleKey = (id: string) => ['face', 'people', id] as const
/** Stop after this many photos in a row fail (no internet, signed out). */
const MAX_FAILS = 5

/** The face of a group, cut out of its photo. box = [x, y, width, height, photo width / height]. */
function FaceCircle({ cover }: { cover: FacePersonDto['cover'] }) {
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

interface Progress {
  text: string
  done: number
  total: number
}

/** Reads the photos still to be read, then the new selfies, in this browser tab. */
function useScanner(projectId: string) {
  const qc = useQueryClient()
  const [progress, setProgress] = useState<Progress | null>(null)
  const stop = useRef(false)
  const busy = useRef(false)
  const base = `/face-recognition/${projectId}/people`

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

  const run = useCallback(
    async (photos: boolean) => {
      if (busy.current) return
      busy.current = true
      stop.current = false
      try {
        const data = await api.get<FacePeopleDto>(base)
        const pending = photos ? data.pending : []
        if (!pending.length && !data.selfies.length) {
          if (photos) toast.success('No new photos to read')
          return
        }
        setProgress({ text: 'Getting the face finder ready…', done: 0, total: 0 })
        await loadFaceEngine()
        let failed = 0
        let row = 0
        let lastRefresh = Date.now()
        for (const [i, p] of pending.entries()) {
          if (stop.current) break
          setProgress({ text: `Reading photo ${nf.format(i + 1)} of ${nf.format(pending.length)}`, done: i, total: pending.length })
          try {
            const found = await findFaces(p.url)
            await api.post(`${base}/photo`, { photoId: p.photoId, aspect: found.aspect, faces: found.faces.map(({ box, descriptor }) => ({ box, descriptor })) })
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
        for (const [i, s] of data.selfies.entries()) {
          if (stop.current) break
          setProgress({ text: `Reading guest selfie ${i + 1} of ${data.selfies.length}`, done: i, total: data.selfies.length })
          try {
            await api.post(`${base}/selfie`, { guestId: s.guestId, descriptor: await readSelfie(s.url) })
          } catch {
            failed++
          }
        }
        if (!stop.current) await api.post(`${base}/link`)
        if (failed) toast.error(`${failed} could not be read. Press Find people to try them again.`)
        else if (photos) toast.success(stop.current ? 'Stopped. What was read is saved.' : 'Done')
      } catch (e) {
        toast.error(message(e, 'Could not read the photos'))
      } finally {
        busy.current = false
        setProgress(null)
        refresh()
      }
    },
    [base, refresh],
  )

  return { progress, run, stop: () => (stop.current = true), refresh }
}

function Person({ event, personId, people, onBack, onReview, refresh }: { event: FaceEventDto; personId: string; people: FacePersonDto[]; onBack: () => void; onReview: (guestId: string) => void; refresh: () => void }) {
  const base = `/face-recognition/${event.projectId}/people/${personId}`
  const qc = useQueryClient()
  const key = [...peopleKey(event.projectId), personId]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<FacePersonDetailDto>(base) })
  const guests = useFaceGuests(event.projectId, {})
  const { reviewed, send } = useFaceActions(event.projectId)
  const confirm = useConfirm()
  const [name, setName] = useState<string | null>(null)
  const [from, setFrom] = useState('')
  const change = useMutation({
    mutationFn: (fn: () => Promise<FacePersonDetailDto>) => fn(),
    onSuccess: (d) => {
      qc.setQueryData(key, d)
      setName(null)
      setFrom('')
      refresh()
    },
    onError: (e) => toast.error(message(e, 'Could not save')),
  })

  if (q.isPending) return <Spinner label="Loading" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const { person: p, photos } = q.data
  const sent = p.guestStatus === 'SENT'

  // The studio has these photos on screen: Send marks them reviewed, then sends. The window is opened
  // during the click, so the browser doesn't block it.
  const sendNow = async () => {
    const w = window.open('', '_blank')
    try {
      if (p.guestStatus !== 'REVIEWED' && !sent) await reviewed.mutateAsync(p.guestId!)
      const r = await send.mutateAsync({ guestId: p.guestId!, kind: 'photos' })
      if (w) w.location.href = r.link
      else window.location.href = r.link
      toast.success(`Sent to ${p.guestName} · 1 credit`)
      refresh()
    } catch (e) {
      w?.close()
      toast.error(message(e, 'Could not send'))
    }
  }

  return (
    <div className="stack">
      <button type="button" className="btn btn-ghost fr-back-btn" onClick={onBack}>
        <i className="bi bi-arrow-left" aria-hidden="true" /> All people
      </button>
      <Card>
        <div className="fr-person-head">
          <FaceCircle cover={p.cover} />
          <div>
            <h2>{facePersonLabel(p)}</h2>
            <p className="muted">
              {nf.format(p.photos)} photo{p.photos === 1 ? '' : 's'} {p.guestStatus && <GuestStatus s={p.guestStatus} />}
            </p>
          </div>
        </div>
        <div className="fr-person-form">
          <label>
            <span>Registered guest</span>
            <select aria-label="Registered guest" value={p.guestId ?? ''} disabled={change.isPending} onChange={(e) => change.mutate(() => api.put(base, { guestId: e.target.value || null }))}>
              <option value="">Not a registered guest</option>
              {(guests.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.phone.replace(/^\+91/, '+91 ')}
                </option>
              ))}
            </select>
          </label>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              change.mutate(() => api.put(base, { name: name ?? p.name }))
            }}
          >
            <label>
              <span>Name</span>
              <input aria-label="Name" maxLength={60} value={name ?? p.name} placeholder={p.guestName ?? `Person ${p.number}`} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-ghost" disabled={name === null || name === p.name || change.isPending}>
              Save name
            </button>
          </form>
          <div>
            <label>
              <span>Same person as</span>
              <select aria-label="Same person as" value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Choose to merge…</option>
                {people
                  .filter((x) => x.id !== p.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {facePersonLabel(x)} · {x.photos} photos
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!from || change.isPending}
              onClick={() =>
                void confirm({
                  title: 'Merge these two?',
                  message: 'Their photos become one person. A single wrong photo can be taken out again.',
                  confirmLabel: 'Merge',
                  icon: 'people',
                  onConfirm: async () => {
                    await change.mutateAsync(() => api.post(`${base}/merge`, { fromId: from }))
                  },
                })
              }
            >
              Merge
            </button>
          </div>
        </div>
        <div className="fr-person-actions">
          {p.guestId && (
            <button type="button" className="btn btn-primary" disabled={send.isPending || reviewed.isPending} onClick={() => void sendNow()}>
              <i className="bi bi-whatsapp" aria-hidden="true" /> {sent ? 'Send again' : 'Send'}
            </button>
          )}
          {p.guestId && (
            <button type="button" className="btn btn-ghost" onClick={() => onReview(p.guestId!)}>
              <i className="bi bi-plus-lg" aria-hidden="true" /> Check or add missed photos
            </button>
          )}
          <a className="btn btn-ghost" href={fileUrl(`/api/v1${base}/zip`)}>
            <i className="bi bi-download" aria-hidden="true" /> Download photos
          </a>
        </div>
        {p.guestId && <p className="muted fr-note">Check the photos below before you send. Sending uses 1 WhatsApp credit.</p>}
      </Card>
      <section aria-label={`Photos of ${facePersonLabel(p)}`}>
        <div className="fr-photo-grid whole">
          {photos.map((ph) => (
            <figure key={ph.photoId} className="fr-photo">
              <img src={fileUrl(ph.thumbUrl)} alt="" loading="lazy" />
              {photos.length > 1 && (
                <button type="button" className="fr-photo-x" title="Not this person" aria-label="Remove this photo (not this person)" disabled={change.isPending} onClick={() => change.mutate(() => api.delete(`${base}/photos/${ph.photoId}`))}>
                  <i className="bi bi-x-lg" aria-hidden="true" />
                </button>
              )}
            </figure>
          ))}
        </div>
      </section>
    </div>
  )
}

export function PeopleTab({ event, personId, onPick, onReview }: { event: FaceEventDto; personId: string | null; onPick: (id: string) => void; onReview: (guestId: string) => void }) {
  const { save } = useFaceActions(event.projectId)
  const scanner = useScanner(event.projectId)
  const q = useQuery({ queryKey: peopleKey(event.projectId), queryFn: () => api.get<FacePeopleDto>(`/face-recognition/${event.projectId}/people`) })
  const [folders, setFolders] = useState<string[]>(event.setup.scanFolderIds)
  const dirty = folders.slice().sort().join() !== event.setup.scanFolderIds.slice().sort().join()
  const data = q.data
  const { run, progress } = scanner

  // Guests who registered since the last visit are matched when the page is opened.
  const lateSelfies = Boolean(data?.people.length && data.selfies.length)
  const ran = useRef(false)
  useEffect(() => {
    if (!lateSelfies || ran.current) return
    ran.current = true
    void run(false)
  }, [lateSelfies, run])

  const findPeople = async () => {
    try {
      if (dirty) await save.mutateAsync({ ...event.setup, scanFolderIds: folders })
    } catch (e) {
      toast.error(message(e, 'Could not save the folder choice'))
      return
    }
    await run(true)
  }

  if (q.isPending) return <Spinner label="Loading" />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (personId) return <Person key={personId} event={event} personId={personId} people={data!.people} onBack={() => onPick('')} onReview={onReview} refresh={scanner.refresh} />

  return (
    <div className="stack">
      <Card title="Find people">
        <p className="muted">Choose the photo folders of this event, then press Find people. Photos are only read, never changed.</p>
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
          <button type="button" className="btn btn-primary" disabled={!folders.length || save.isPending} onClick={() => void findPeople()}>
            <i className="bi bi-person-bounding-box" aria-hidden="true" /> Find people
          </button>
        )}
      </Card>
      <Card title={`People (${nf.format(data!.people.length)})`}>
        <p className="muted" data-testid="face-people-summary">
          {nf.format(data!.scanned)} photos read · {nf.format(data!.noFace)} with no face · {nf.format(data!.pending.length)} still to read
        </p>
        {data!.people.length === 0 ? (
          <EmptyState icon="people" title="No people yet" text="Press Find people to group the faces in your photos." />
        ) : (
          <div className="fr-people" data-testid="face-people">
            {data!.people.map((p) => (
              <button key={p.id} type="button" className="fr-person" onClick={() => onPick(p.id)}>
                <FaceCircle cover={p.cover} />
                <strong>{facePersonLabel(p)}</strong>
                <span>
                  {nf.format(p.photos)} photo{p.photos === 1 ? '' : 's'}
                </span>
                {p.guestStatus && <GuestStatus s={p.guestStatus} />}
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
