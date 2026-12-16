import { useMutation, useQuery } from '@tanstack/react-query'
import { FACE_EVENT_STATUS_LABELS, type FaceEventDto, type FaceEventStatus } from '@weddyzone/shared'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useFaceEvents, useFaceSummary } from '../../components/face/faceApi'
import { Modal } from '../../components/Modal'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, StatCard, TableSkeleton } from '../../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../../hooks/useUrlState'
import { api, isApiError } from '../../lib/api'
import { formatIstDate } from '../../lib/admin'

const SIZES = ['10', '25', '50', '100']
const STATUS_TONE: Record<FaceEventStatus, string> = { WAITING_GUESTS: 'muted', WAITING_PHOTOS: 'muted', READY_TO_REVIEW: 'warn', ACTIVE: 'ok', CLOSED: 'muted' }
const nf = new Intl.NumberFormat('en-IN')

/** What a non-VIP studio sees: what the feature does, and Upgrade to VIP. */
export function FaceUpgrade({ disabled }: { disabled?: boolean }) {
  return (
    <div className="stack fr-page">
      <PageHeader eyebrow="Services" title="Face Recognition" subtitle="Guests scan a QR, take a selfie, and get only their own photos on WhatsApp." />
      <Card>
        <div className="fr-upgrade">
          <i className="bi bi-person-bounding-box" aria-hidden="true" />
          <h2>{disabled ? 'Face Recognition is turned off for your studio' : 'Face Recognition and QR & Setup are part of the VIP plan'}</h2>
          {disabled ? (
            <p>Please contact Wedmanage support.</p>
          ) : (
            <>
              <ol className="fr-upgrade-steps">
                <li>Show a QR at the wedding: guests scan it, fill a short form and take a selfie.</li>
                <li>After the wedding, scan the edited folders: the AI finds each guest’s photos.</li>
                <li>Check the matches, then send each guest a private gallery of only their photos on WhatsApp.</li>
              </ol>
              <Link to="/subscriptions" className="btn btn-primary">
                <i className="bi bi-stars" aria-hidden="true" /> Upgrade to VIP
              </Link>
            </>
          )}
        </div>
      </Card>
    </div>
  )
}

function EnableModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [projectId, setProjectId] = useState('')
  const [search, setSearch] = useState('')
  const candidates = useQuery({ queryKey: ['face', 'candidates'], queryFn: () => api.get<{ projectId: string; eventName: string; customerName: string; eventDate: string }[]>('/face-recognition/candidates') })
  const enable = useMutation({ mutationFn: () => api.post<FaceEventDto>('/face-recognition/events', { projectId }), onSuccess: (d) => navigate(`/face-recognition/${d.projectId}`) })
  const list = (candidates.data ?? []).filter((c) => !search || `${c.eventName} ${c.customerName}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <Modal
      open
      onClose={onClose}
      title="Enable for an event"
      subtitle="Choose one of your Photo Selection events. Each event can have one Face Recognition setup."
      icon="person-bounding-box"
      busy={enable.isPending}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!projectId || enable.isPending} onClick={() => enable.mutate()}>
            {enable.isPending ? 'Enabling…' : 'Enable'}
          </button>
        </>
      }
    >
      <label className="search fr-modal-search">
        <i className="bi bi-search" aria-hidden="true" />
        <input type="search" placeholder="Search event or customer" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search event or customer" />
      </label>
      {candidates.isPending ? (
        <TableSkeleton rows={4} cols={2} />
      ) : candidates.isError ? (
        <ErrorState error={candidates.error} onRetry={() => candidates.refetch()} />
      ) : list.length === 0 ? (
        <p className="muted">{candidates.data?.length ? 'No events match.' : 'Every event already has Face Recognition, or you have no Photo Selection events yet.'}</p>
      ) : (
        <div className="fr-pick-list" role="radiogroup" aria-label="Event">
          {list.map((c) => (
            <label key={c.projectId} className={`fr-pick${projectId === c.projectId ? ' on' : ''}`}>
              <input type="radio" name="fr-project" value={c.projectId} checked={projectId === c.projectId} onChange={() => setProjectId(c.projectId)} />
              <span>
                <strong>{c.eventName}</strong>
                <small>
                  {c.customerName} · {formatIstDate(c.eventDate)}
                </small>
              </span>
            </label>
          ))}
        </div>
      )}
      {enable.isError && (
        <p className="field-error" role="alert">
          {isApiError(enable.error) ? enable.error.message : 'Could not enable it'}
        </p>
      )}
    </Modal>
  )
}

/** /face-recognition: every event using Face Recognition. */
export default function FaceEvents() {
  const summary = useFaceSummary()
  const [url, setUrl] = useUrlState({ search: '', page: '1', limit: '10', enable: '' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v, page: '1' }))
  const page = Math.max(1, Number(url.page) || 1)
  const limit = SIZES.includes(url.limit) ? Number(url.limit) : 10
  const available = summary.data?.available === true
  const list = useFaceEvents({ page, limit, search: url.search || undefined }, available)

  if (summary.isPending) return <TableSkeleton rows={4} cols={6} />
  if (summary.isError) return <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
  if (!available) return <FaceUpgrade disabled={summary.data?.unavailableReason === 'DISABLED_BY_ADMIN'} />
  const s = summary.data!
  const rows = list.data?.data ?? []
  // Not on VIP, but keeping events set up before: those work, new ones need VIP.
  const enableButton = s.canEnable ? (
    <button type="button" className="btn btn-primary" onClick={() => setUrl({ enable: '1' })}>
      <i className="bi bi-plus-lg" aria-hidden="true" /> Enable for an event
    </button>
  ) : (
    <Link to="/subscriptions" className="btn btn-primary">
      <i className="bi bi-stars" aria-hidden="true" /> Upgrade to VIP
    </Link>
  )

  return (
    <div className="stack fr-page">
      <PageHeader eyebrow="Services" title="Face Recognition" subtitle="Guests register with a selfie; the AI finds their photos; you check and send each guest only their photos." actions={enableButton} />
      {!s.canEnable && (
        <p className="muted" data-testid="face-kept-note">
          The events below keep working on your plan. Face Recognition and QR &amp; Setup for new events are part of the VIP plan.
        </p>
      )}
      <div className="grid fr-summary">
        <StatCard icon="calendar-event" label="Events using Face Recognition" value={nf.format(s.events)} tone="wine" />
        <StatCard icon="people" label="Guests registered" value={nf.format(s.guests)} tone="royal" />
        <StatCard icon="images" label="Photos scanned" value={nf.format(s.scanned)} tone="gold" />
        <StatCard icon="whatsapp" label="Photos delivered" value={nf.format(s.delivered)} tone="green" />
      </div>
      <Card title="Events" flush>
        <div className="list-toolbar">
          <label className="search">
            <i className="bi bi-search" aria-hidden="true" />
            <input type="search" placeholder="Search event or customer" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search event or customer" />
          </label>
          <label className="ex-size">
            <select aria-label="Entries per page" value={String(limit)} onChange={(e) => setUrl({ limit: e.target.value, page: '1' })}>
              {SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <span>per page</span>
          </label>
        </div>
        {list.isPending ? (
          <TableSkeleton rows={5} cols={8} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          url.search ? (
            <EmptyState icon="search" title="No events match" text="Try another name." />
          ) : (
            <EmptyState icon="person-bounding-box" title="No events yet" text="Turn on Face Recognition for one of your Photo Selection events." action={enableButton} />
          )
        ) : (
          <div className="pl-scroll">
            <table className="pl-table fr-table" data-testid="face-events-table">
              <thead>
                <tr>
                  <th className="pl-c-sno">S.No</th>
                  <th>Event</th>
                  <th>Photos scanned</th>
                  <th>Guests</th>
                  <th>Matched</th>
                  <th>Delivered</th>
                  <th>Status</th>
                  <th className="pl-c-action">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.projectId}>
                    <td className="pl-c-sno">{(page - 1) * limit + i + 1}</td>
                    <td>
                      <strong className="pl-name">{r.eventName}</strong>
                      <span className="pl-event">
                        {r.customerName} · {formatIstDate(r.eventDate)}
                      </span>
                    </td>
                    <td>{nf.format(r.scanned)}</td>
                    <td>{nf.format(r.guests)}</td>
                    <td>{nf.format(r.matched)}</td>
                    <td>{nf.format(r.delivered)}</td>
                    <td>
                      <span className={`fr-status ${STATUS_TONE[r.status]}`}>{FACE_EVENT_STATUS_LABELS[r.status]}</span>
                    </td>
                    <td className="pl-c-action">
                      <Link className="pl-act manage" to={`/face-recognition/${r.projectId}`} aria-label={`Open ${r.eventName}`}>
                        <i className="bi bi-box-arrow-up-right" aria-hidden="true" /> Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.meta.total} onPage={(p) => setUrl({ page: String(p) })} />}
      </Card>
      {url.enable === '1' && s.canEnable && <EnableModal onClose={() => setUrl({ enable: '' })} />}
    </div>
  )
}
