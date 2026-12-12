import { useQuery } from '@tanstack/react-query'
import { FACE_GUEST_STATUS_LABELS, FACE_GUEST_STATUSES, faceDeletionText, FACE_SIDE_LABELS, FACE_SIDES, type FaceEventDto, type FaceGuestDto, type FaceGuestStatus } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useFaceActions, useFaceGuests, useFaceReview } from '../../components/face/faceApi'
import { Modal, useConfirm } from '../../components/Modal'
import { Card, EmptyState, ErrorState, Spinner, TableSkeleton } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'

const nf = new Intl.NumberFormat('en-IN')
const STATUS_TONE: Record<FaceGuestStatus, string> = { WAITING: 'muted', MATCHED: 'warn', REVIEWED: 'info', SENT: 'ok' }

export function GuestStatus({ s }: { s: FaceGuestStatus }) {
  return <span className={`fr-status ${STATUS_TONE[s]}`}>{FACE_GUEST_STATUS_LABELS[s]}</span>
}

/**
 * "Send": like reminders today, 1 WhatsApp credit; opens the studio's own WhatsApp with the message.
 * The window is opened during the click, so the browser doesn't block it.
 */
export function useSendToGuest(projectId: string) {
  const { send } = useFaceActions(projectId)
  return async (guest: FaceGuestDto, kind: 'photos' | 'not_found' = 'photos') => {
    const w = window.open('', '_blank')
    try {
      const r = await send.mutateAsync({ guestId: guest.id, kind })
      if (w) w.location.href = r.link
      else window.location.href = r.link
      toast.success(`Sent to ${guest.name} · 1 credit`)
      return true
    } catch (e) {
      w?.close()
      toast.error(isApiError(e) ? e.message : 'Could not send')
      return false
    }
  }
}

// ---------------------------------------------------------------- Tab 2: guests

export function GuestsTab({ event, onReview }: { event: FaceEventDto; onReview: (guestId: string) => void }) {
  const [search, setSearch] = useState('')
  const [side, setSide] = useState('')
  const [status, setStatus] = useState('')
  const q = useFaceGuests(event.projectId, { search: search || undefined, side: side || undefined, status: status || undefined })
  const { deleteGuest } = useFaceActions(event.projectId)
  const confirm = useConfirm()
  const sendTo = useSendToGuest(event.projectId)
  const rows = q.data ?? []

  return (
    <Card title={`Guests (${nf.format(event.stats.guests)})`} flush>
      <div className="list-toolbar fr-toolbar">
        <label className="search">
          <i className="bi bi-search" aria-hidden="true" />
          <input type="search" placeholder="Search name or WhatsApp number" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search name or WhatsApp number" />
        </label>
        <select aria-label="Side" value={side} onChange={(e) => setSide(e.target.value)}>
          <option value="">All sides</option>
          {FACE_SIDES.map((s) => (
            <option key={s} value={s}>
              {FACE_SIDE_LABELS[s]}
            </option>
          ))}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {FACE_GUEST_STATUSES.map((s) => (
            <option key={s} value={s}>
              {FACE_GUEST_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      {q.isPending ? (
        <TableSkeleton rows={5} cols={8} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="people" title={search || side || status ? 'No guests match' : 'No guests yet'} text={search || side || status ? 'Try other filters.' : 'Guests appear here once they scan the QR and register.'} />
      ) : (
        <div className="pl-scroll">
          <table className="pl-table fr-table" data-testid="face-guests-table">
            <thead>
              <tr>
                <th className="pl-c-sno">S.No</th>
                <th>Selfie</th>
                <th>Name</th>
                <th>WhatsApp</th>
                <th>Side</th>
                <th>Photos found</th>
                <th>Status</th>
                <th className="pl-c-action">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g, i) => (
                <tr key={g.id}>
                  <td className="pl-c-sno">{i + 1}</td>
                  <td>
                    <img className="fr-selfie" src={fileUrl(g.selfieUrl)} alt={`${g.name}’s selfie`} loading="lazy" />
                  </td>
                  <td>
                    <strong className="pl-name">{g.name}</strong>
                    {g.selfieUnclear && <span className="pl-event fr-unclear">Selfie unclear: ask them to scan the QR again</span>}
                  </td>
                  <td>{g.phone.replace(/^\+91/, '+91 ')}</td>
                  <td>{g.side ? FACE_SIDE_LABELS[g.side] : '—'}</td>
                  <td>{nf.format(g.photosFound)}</td>
                  <td>
                    <GuestStatus s={g.status} />
                    <span className="pl-event fr-delete-note">{faceDeletionText(g.deleteOn, event.setup.retentionDays)}</span>
                  </td>
                  <td className="pl-c-action">
                    <div className="pl-actions">
                      <button type="button" className="pl-act manage" onClick={() => onReview(g.id)} aria-label={`Review ${g.name}`}>
                        <i className="bi bi-eye" aria-hidden="true" /> Review
                      </button>
                      <button
                        type="button"
                        className="pl-act upload"
                        disabled={g.status !== 'REVIEWED' && g.status !== 'SENT'}
                        title={g.status === 'REVIEWED' || g.status === 'SENT' ? undefined : 'Review first'}
                        onClick={() => void sendTo(g)}
                        aria-label={`Send to ${g.name}`}
                      >
                        <i className="bi bi-whatsapp" aria-hidden="true" /> Send
                      </button>
                      <button
                        type="button"
                        className="pl-act delete"
                        onClick={() =>
                          void confirm({
                            title: `Delete ${g.name}?`,
                            message: 'Their selfie, face data, matches and gallery link are deleted for good.',
                            confirmLabel: 'Delete guest',
                            tone: 'danger',
                            icon: 'trash',
                            onConfirm: async () => {
                              await deleteGuest.mutateAsync(g.id)
                              toast.success(`${g.name} deleted`)
                            },
                          })
                        }
                        aria-label={`Delete ${g.name}`}
                      >
                        <i className="bi bi-trash" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- Review & send

function AddPhotos({ event, guestId, have, onClose }: { event: FaceEventDto; guestId: string; have: Set<string>; onClose: () => void }) {
  const [folderId, setFolderId] = useState(event.folders[0]?.id ?? '')
  const [page, setPage] = useState(1)
  const [picked, setPicked] = useState<string[]>([])
  const { addMatches } = useFaceActions(event.projectId)
  const q = useQuery({
    queryKey: ['face', 'photos', event.projectId, folderId, page],
    queryFn: () => api.get<{ data: { photoId: string; name: string | null; thumbUrl: string }[]; meta: { total: number } }>(`/face-recognition/${event.projectId}/photos`, { folderId: folderId || undefined, page }),
  })
  return (
    <Modal
      open
      onClose={onClose}
      title="Add missed photos"
      size="lg"
      icon="plus-square"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!picked.length || addMatches.isPending}
            onClick={() => addMatches.mutate({ guestId, photoIds: picked }, { onSuccess: () => (toast.success(`${picked.length} photo${picked.length === 1 ? '' : 's'} added`), onClose()) })}
          >
            Add {picked.length || ''} photo{picked.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <select aria-label="Folder" value={folderId} onChange={(e) => (setFolderId(e.target.value), setPage(1))}>
        {event.folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      {q.isPending ? (
        <Spinner label="Loading photos" />
      ) : (
        <div className="fr-photo-grid pick">
          {(q.data?.data ?? []).map((p) => {
            const on = picked.includes(p.photoId)
            const already = have.has(p.photoId)
            return (
              <button
                key={p.photoId}
                type="button"
                className={`fr-photo${on ? ' on' : ''}`}
                disabled={already}
                aria-pressed={on}
                aria-label={`${already ? 'Already added: ' : ''}${p.name ?? 'Photo'}`}
                onClick={() => setPicked((l) => (on ? l.filter((x) => x !== p.photoId) : [...l, p.photoId]))}
              >
                <img src={fileUrl(p.thumbUrl)} alt="" loading="lazy" />
                {(on || already) && <i className="bi bi-check-circle-fill" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
      {q.data && q.data.meta.total > 60 && (
        <div className="fr-pager">
          <button type="button" className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>Page {page}</span>
          <button type="button" className="btn btn-ghost" disabled={page * 60 >= q.data.meta.total} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </Modal>
  )
}

function SendAll({ event, onClose }: { event: FaceEventDto; onClose: () => void }) {
  const q = useFaceGuests(event.projectId, { status: 'REVIEWED' })
  const sendTo = useSendToGuest(event.projectId)
  const [done, setDone] = useState<string[]>([])
  const rows = (q.data ?? []).filter((g) => !done.includes(g.id))
  return (
    <Modal open onClose={onClose} title="Send to all reviewed" subtitle="WhatsApp opens once per guest with their message ready: tap Send in WhatsApp, then come back for the next. 1 credit each." icon="whatsapp">
      {q.isPending ? (
        <Spinner label="Loading" />
      ) : rows.length === 0 ? (
        <p className="muted">{done.length ? `All done: ${done.length} sent.` : 'No reviewed guests are waiting to be sent.'}</p>
      ) : (
        <ul className="fr-send-list">
          {rows.map((g) => (
            <li key={g.id}>
              <span>
                <strong>{g.name}</strong> · {g.photosFound} photos
              </span>
              <button type="button" className="btn btn-primary" onClick={() => void sendTo(g).then((ok) => ok && setDone((d) => [...d, g.id]))}>
                <i className="bi bi-whatsapp" aria-hidden="true" /> Send
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

export function ReviewTab({ event, guestId, onPick }: { event: FaceEventDto; guestId: string | null; onPick: (id: string) => void }) {
  const guests = useFaceGuests(event.projectId, {})
  const review = useFaceReview(event.projectId, guestId)
  const { removeMatch, reviewed } = useFaceActions(event.projectId)
  const sendTo = useSendToGuest(event.projectId)
  const [adding, setAdding] = useState(false)
  const [sendingAll, setSendingAll] = useState(false)
  const r = review.data

  return (
    <div className="fr-review">
      <div className="fr-review-bar">
        <label>
          <span className="sr-only">Guest</span>
          <select aria-label="Guest" value={guestId ?? ''} onChange={(e) => onPick(e.target.value)}>
            <option value="" disabled>
              Choose a guest…
            </option>
            {(guests.data ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} · {FACE_GUEST_STATUS_LABELS[g.status]} · {g.photosFound} photos
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-ghost" onClick={() => setSendingAll(true)}>
          <i className="bi bi-send" aria-hidden="true" /> Send to all reviewed
        </button>
      </div>
      {!guestId ? (
        <EmptyState icon="person-check" title="Choose a guest" text="Check the photos the AI found for them, then mark them as reviewed and send." />
      ) : review.isPending ? (
        <Spinner label="Loading" />
      ) : review.isError ? (
        <ErrorState error={review.error} onRetry={() => review.refetch()} />
      ) : (
        r && (
          <div className="fr-review-grid">
            <aside className="fr-review-guest">
              <img src={fileUrl(r.guest.selfieUrl)} alt={`${r.guest.name}’s selfie`} />
              <h3>{r.guest.name}</h3>
              <p>{r.guest.phone}</p>
              <GuestStatus s={r.guest.status} />
              <div className="fr-review-actions">
                <button type="button" className="btn btn-ghost" onClick={() => setAdding(true)}>
                  <i className="bi bi-plus-lg" aria-hidden="true" /> Add missed photos
                </button>
                {r.guest.status !== 'REVIEWED' && r.guest.status !== 'SENT' && (
                  <button type="button" className="btn btn-primary" disabled={!r.matches.length || reviewed.isPending} onClick={() => reviewed.mutate(r.guest.id, { onError: (e) => toast.error(isApiError(e) ? e.message : 'Could not save') })}>
                    <i className="bi bi-check2-circle" aria-hidden="true" /> Mark as reviewed
                  </button>
                )}
                {(r.guest.status === 'REVIEWED' || r.guest.status === 'SENT') && (
                  <button type="button" className="btn btn-primary" onClick={() => void sendTo(r.guest)}>
                    <i className="bi bi-whatsapp" aria-hidden="true" /> {r.guest.status === 'SENT' ? 'Send again' : 'Send'}
                  </button>
                )}
                {!r.matches.length && r.guest.status === 'WAITING' && (
                  <button type="button" className="btn btn-ghost" onClick={() => void sendTo(r.guest, 'not_found')}>
                    Send “We couldn’t find your photos yet”
                  </button>
                )}
              </div>
            </aside>
            <section aria-label={`Photos found for ${r.guest.name}`}>
              {r.matches.length === 0 ? (
                <EmptyState icon="images" title="No photos yet" text="Press Find guests on the People tab, or add photos by hand." />
              ) : (
                <div className="fr-photo-grid">
                  {r.matches.map((m) => (
                    <figure key={m.id} className="fr-photo">
                      <img src={fileUrl(m.thumbUrl)} alt="" loading="lazy" />
                      {(m.source === 'manual' || m.similarity !== null) && <figcaption>{m.source === 'manual' ? 'Added' : `${m.similarity?.toFixed(1)}%`}</figcaption>}
                      <button type="button" className="fr-photo-x" aria-label="Remove this photo (wrong match)" onClick={() => removeMatch.mutate({ guestId: r.guest.id, matchId: m.id })}>
                        <i className="bi bi-x-lg" aria-hidden="true" />
                      </button>
                    </figure>
                  ))}
                </div>
              )}
            </section>
          </div>
        )
      )}
      {adding && r && <AddPhotos event={event} guestId={r.guest.id} have={new Set(r.matches.map((m) => m.photoId))} onClose={() => setAdding(false)} />}
      {sendingAll && <SendAll event={event} onClose={() => setSendingAll(false)} />}
    </div>
  )
}
