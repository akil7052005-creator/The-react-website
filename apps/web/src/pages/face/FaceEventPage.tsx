import { Link, useParams } from 'react-router-dom'
import { useFaceEvent, useFaceSummary } from '../../components/face/faceApi'
import { ErrorState, PageHeader, PageSkeleton } from '../../components/ui'
import { useUrlState } from '../../hooks/useUrlState'
import { formatIstDate } from '../../lib/admin'
import { isApiError } from '../../lib/api'
import { BoothTab } from './BoothTab'
import { FaceUpgrade } from './FaceEvents'
import { GuestsTab, ReviewTab } from './GuestTabs'
import { PeopleTab } from './PeopleTab'
import { SetupTab } from './SetupTab'

const TABS = [
  ['people', 'People', 'person-bounding-box'],
  ['guests', 'Guests', 'people'],
  ['booth', 'Selfie booth', 'camera'],
  ['setup', 'QR & Setup', 'qr-code'],
] as const

/** /face-recognition/:projectId: one event, in tabs. */
export default function FaceEventPage() {
  const { projectId = '' } = useParams()
  const summary = useFaceSummary()
  const q = useFaceEvent(projectId)
  const [url, setUrl] = useUrlState({ tab: '', guest: '', person: '' })

  if (summary.data && !summary.data.available) return <FaceUpgrade disabled={summary.data.unavailableReason === 'DISABLED_BY_ADMIN'} />
  if (q.isPending) return <PageSkeleton />
  // A studio that keeps some events opened one it doesn't keep: the upgrade prompt, not an error.
  if (q.isError && summary.data && !summary.data.canEnable && isApiError(q.error) && q.error.status === 403) return <FaceUpgrade />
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
        {tab === 'booth' && <BoothTab projectId={e.projectId} />}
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
