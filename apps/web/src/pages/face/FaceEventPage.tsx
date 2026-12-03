import { Link, useParams } from 'react-router-dom'
import { useFaceEvent, useFacePeople, useFaceSummary } from '../../components/face/faceApi'
import { ErrorState, PageHeader, PageSkeleton } from '../../components/ui'
import { useUrlState } from '../../hooks/useUrlState'
import { formatIstDate } from '../../lib/admin'
import { FaceUpgrade } from './FaceEvents'
import { GuestsTab, ReviewTab, ScanTab } from './GuestTabs'
import { PeopleTab } from './PeopleTab'
import { SetupTab } from './SetupTab'

const TABS = [
  ['setup', 'QR & Setup', 'qr-code'],
  ['guests', 'Guests', 'people'],
  ['scan', 'Scan photos', 'images'],
  ['review', 'Review & Send', 'send-check'],
] as const

/** With the People page on (FACE_PEOPLE_ENABLED): People replaces Scan photos and Review & Send. */
const PEOPLE_TABS = [
  ['people', 'People', 'person-bounding-box'],
  ['guests', 'Guests', 'people'],
  ['setup', 'QR & Setup', 'qr-code'],
] as const

/** /face-recognition/:projectId: one event, in tabs. */
export default function FaceEventPage() {
  const { projectId = '' } = useParams()
  const summary = useFaceSummary()
  const q = useFaceEvent(projectId)
  const people = useFacePeople()
  const [url, setUrl] = useUrlState({ tab: people ? '' : 'setup', guest: '', person: '' })
  const tabs: readonly (readonly [string, string, string])[] = people ? PEOPLE_TABS : TABS

  if (summary.data && !summary.data.available) return <FaceUpgrade disabled={summary.data.unavailableReason === 'DISABLED_BY_ADMIN'} />
  if (q.isPending) return <PageSkeleton />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const e = q.data
  // People mode opens on People once photos have been read; a new event starts at the QR.
  const tab = tabs.some(([k]) => k === url.tab) ? url.tab : people && e.stats.scanned > 0 ? 'people' : 'setup'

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
        {tabs.map(([k, label, icon]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setUrl(people ? { tab: k, guest: '', person: '' } : { tab: k })}>
            <i className={`bi bi-${icon}`} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'setup' && <SetupTab key={e.code} event={e} />}
        {tab === 'people' && <PeopleTab event={e} personId={url.person || null} onPick={(id) => setUrl({ tab: 'people', person: id })} onReview={(id) => setUrl({ tab: 'guests', guest: id, person: '' })} />}
        {tab === 'guests' && !(people && url.guest) && <GuestsTab event={e} onReview={(id) => setUrl({ tab: people ? 'guests' : 'review', guest: id })} />}
        {tab === 'guests' && people && url.guest && (
          <div className="stack">
            <button type="button" className="btn btn-ghost fr-back-btn" onClick={() => setUrl({ guest: '' })}>
              <i className="bi bi-arrow-left" aria-hidden="true" /> All guests
            </button>
            <ReviewTab event={e} guestId={url.guest} onPick={(id) => setUrl({ guest: id })} />
          </div>
        )}
        {tab === 'scan' && <ScanTab event={e} />}
        {tab === 'review' && <ReviewTab event={e} guestId={url.guest || null} onPick={(id) => setUrl({ guest: id })} />}
      </div>
    </div>
  )
}
