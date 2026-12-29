import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useFaceEvent, useFaceSummary } from '../../components/face/faceApi'
import { liveRunner } from '../../components/face/live/liveRunner'
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from '../../components/ui'
import { useUrlState } from '../../hooks/useUrlState'
import { formatIstDate } from '../../lib/admin'
import { isApiError } from '../../lib/api'
import { FaceUpgrade } from './FaceEvents'
import { GuestsTab, ReviewTab } from './GuestTabs'
import { LiveTab } from './LiveTab'
import { PeopleTab } from './PeopleTab'
import { SetupTab } from './SetupTab'

const TABS = [
  ['people', 'People', 'person-bounding-box'],
  ['guests', 'Guests', 'people'],
  ['live', 'Live', 'broadcast'],
  ['setup', 'QR & Setup', 'qr-code'],
] as const

/** /face-recognition/:projectId: one event, in tabs. */
export default function FaceEventPage() {
  const { projectId = '' } = useParams()
  const summary = useFaceSummary()
  const q = useFaceEvent(projectId)
  const [url, setUrl] = useUrlState({ tab: '', guest: '', person: '' })
  const qc = useQueryClient()
  // After a reload, the Live tab's folder is watched again, whichever tab this page opens on.
  useEffect(() => {
    if (projectId) void liveRunner.checkResume(projectId, qc)
  }, [projectId, qc])

  if (summary.data && !summary.data.available) return <FaceUpgrade disabled={summary.data.unavailableReason === 'DISABLED_BY_ADMIN'} />
  if (q.isPending) return <PageSkeleton />
  // A studio that keeps some events opened one it doesn't keep: the upgrade prompt, not an error.
  if (q.isError && summary.data && !summary.data.canEnable && isApiError(q.error) && q.error.status === 403) return <FaceUpgrade />
  // The event is gone (deleted, or not this login's): trying again can never work, so the way back is offered instead.
  if (q.isError && isApiError(q.error) && q.error.status === 404) {
    return (
      <EmptyState
        icon="calendar-x"
        title="This event is not available"
        text="It may have been deleted, or it belongs to another studio login. Open it again from the Face Recognition list."
        action={
          <Link className="btn btn-primary" to="/face-recognition">
            Back to Face Recognition
          </Link>
        }
      />
    )
  }
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const e = q.data
  // Opens on People once photos have been read; a new event starts at the QR.
  const tab = TABS.some(([k]) => k === url.tab) ? url.tab : e.stats.scanned > 0 ? 'people' : 'setup'

  return (
    <div className="stack fr-page">
      <PageHeader
        eyebrow={
          <Link to="/face-recognition" className="fr-back">
            <i className="bi bi-arrow-left" aria-hidden="true" /> Face Recognition
          </Link>
        }
        title={e.eventName}
        subtitle={`${e.customerName} · ${formatIstDate(e.eventDate)} · ${e.stats.guests} guests · ${e.stats.scanned} photos scanned`}
      />
      <div className="tabs fr-tabs" role="tablist" aria-label="Face Recognition">
        {TABS.map(([k, label, icon]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setUrl({ tab: k, guest: '', person: '' })}>
            <i className={`bi bi-${icon}`} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'setup' && <SetupTab key={e.code} event={e} />}
        {tab === 'live' && <LiveTab event={e} />}
        {tab === 'people' && <PeopleTab event={e} personId={url.person || null} onPick={(id) => setUrl({ tab: 'people', person: id })} onReview={(id) => setUrl({ tab: 'guests', guest: id, person: '' })} />}
        {tab === 'guests' && !url.guest && <GuestsTab event={e} onReview={(id) => setUrl({ tab: 'guests', guest: id })} />}
        {tab === 'guests' && url.guest && (
          <div className="stack">
            <button type="button" className="btn btn-ghost fr-back-btn" onClick={() => setUrl({ guest: '' })}>
              <i className="bi bi-arrow-left" aria-hidden="true" /> All guests
            </button>
            <ReviewTab event={e} guestId={url.guest} onPick={(id) => setUrl({ guest: id })} />
          </div>
        )}
      </div>
    </div>
  )
}
