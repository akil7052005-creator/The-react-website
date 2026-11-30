import { Link, useParams } from 'react-router-dom'
import { useFaceEvent, useFaceSummary } from '../../components/face/faceApi'
import { ErrorState, PageHeader, PageSkeleton } from '../../components/ui'
import { useUrlState } from '../../hooks/useUrlState'
import { formatIstDate } from '../../lib/admin'
import { FaceUpgrade } from './FaceEvents'
import { GuestsTab, ReviewTab, ScanTab } from './GuestTabs'
import { SetupTab } from './SetupTab'

const TABS = [
  ['setup', 'QR & Setup', 'qr-code'],
  ['guests', 'Guests', 'people'],
  ['scan', 'Scan photos', 'images'],
  ['review', 'Review & Send', 'send-check'],
] as const

/** /face-recognition/:projectId: one event, in four tabs. */
export default function FaceEventPage() {
  const { projectId = '' } = useParams()
  const summary = useFaceSummary()
  const q = useFaceEvent(projectId)
  const [url, setUrl] = useUrlState({ tab: 'setup', guest: '' })
  const tab = TABS.some(([k]) => k === url.tab) ? url.tab : 'setup'

  if (summary.data && !summary.data.available) return <FaceUpgrade disabled={summary.data.unavailableReason === 'DISABLED_BY_ADMIN'} />
  if (q.isPending) return <PageSkeleton />
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const e = q.data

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
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setUrl({ tab: k })}>
            <i className={`bi bi-${icon}`} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'setup' && <SetupTab key={e.code} event={e} />}
        {tab === 'guests' && <GuestsTab event={e} onReview={(id) => setUrl({ tab: 'review', guest: id })} />}
        {tab === 'scan' && <ScanTab event={e} />}
        {tab === 'review' && <ReviewTab event={e} guestId={url.guest || null} onPick={(id) => setUrl({ guest: id })} />}
      </div>
    </div>
  )
}
