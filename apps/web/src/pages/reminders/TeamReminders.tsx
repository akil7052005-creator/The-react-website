import { useQuery } from '@tanstack/react-query'
import { cqDateRange, type BookingDto, type Paginated } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { StudioDefaults } from '../../components/defaultTemplates/StudioDefaults'
import { PickBookingModal } from '../../components/reminders/PickModals'
import { RemindersBanner } from '../../components/reminders/RemindersBanner'
import { TeamRemindersModal } from '../../components/team/TeamBookingReminders'
import { useTeamAssignments, useTeamLive } from '../../components/team/teamApi'
import { TeamTemplates } from '../../components/team/TeamTemplates'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '../../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { NAV_LABELS, REMINDERS } from '../../nav'
import { formatDate } from '../../utils/format'

const LIMIT = 10

/**
 * Reminders → Team (Assign team on): each booking with its team reminders (the messages to its Captain and
 * members, Send on WhatsApp for those not sent yet), and Add reminder for a one-off one. Only what reminders
 * need: who, which event and when (assigning the team is on Booking & Quotation → Booking). Templates: the Team
 * templates (On, Timing and Sending like the other tabs) and the team messages' wording.
 */
export default function TeamReminders() {
  const live = useTeamLive()
  const [url, setUrl] = useUrlState({ tab: '', search: '', page: '1' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const page = Math.max(1, Number(url.page) || 1)
  const templatesTab = url.tab === 'templates'
  const list = useQuery({
    queryKey: ['reminders', 'bookings', { search: url.search, status: '', page, limit: LIMIT }],
    queryFn: () => api.get<Paginated<BookingDto>>('/bookings', { search: url.search, status: '', page, limit: LIMIT }),
    placeholderData: (prev) => prev,
    enabled: live && !templatesTab,
  })
  const rows = list.data?.data ?? []
  // Whether a booking has a team (its reminders need one); not shown as a column.
  const team = useTeamAssignments(rows.map((b) => b.id))
  const [viewing, setViewing] = useState<{ booking: BookingDto; adding?: boolean; assigned: boolean } | null>(null)
  const [picking, setPicking] = useState(false)
  if (!live) return <Navigate to={REMINDERS.customer} replace />

  return (
    <div className="stack rm-page">
      <PageHeader
        eyebrow={NAV_LABELS.reminders}
        title="Team reminders"
        subtitle="Reminders to the Captain and the team of each booking, sent on WhatsApp."
        actions={
          templatesTab ? undefined : (
            <button className="btn btn-primary" onClick={() => setPicking(true)}>
              <i className="bi bi-bell" /> Add reminder
            </button>
          )
        }
      />
      <RemindersBanner />
      <div className="tabs rm-tabs" role="tablist" aria-label="Team reminders">
        <button role="tab" aria-selected={!templatesTab} className={!templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: '' })}>
          Bookings
        </button>
        <button role="tab" aria-selected={templatesTab} className={templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: 'templates' })}>
          Templates
        </button>
      </div>
      {templatesTab ? (
        <Card title="Message templates" flush>
          <div className="rm-card-pad">
            <StudioDefaults types={['TEAM']} section="team" />
            <TeamTemplates />
          </div>
        </Card>
      ) : (
        <Card title="Bookings" flush>
          <div className="list-toolbar rm-toolbar">
            <label className="search">
              <i className="bi bi-search" />
              <input type="search" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search name or phone" />
            </label>
          </div>
          {list.isPending ? (
            <TableSkeleton rows={5} cols={5} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState icon="people" title={url.search ? 'No bookings match' : 'No bookings yet'} text={url.search ? 'Try another name or phone.' : 'Bookings show here once added; assign a team to send its reminders.'} />
          ) : (
            <div className="table-wrap">
              <table className="table rm-table" data-testid="team-reminders-table">
                <thead>
                  <tr>
                    <th className="rm-c-sno">S.No</th>
                    <th>Name</th>
                    <th>Event</th>
                    <th>Event Date</th>
                    <th className="rm-c-act">Reminders</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b, i) => (
                    <tr key={b.id}>
                      <td className="rm-c-sno">{(page - 1) * LIMIT + i + 1}</td>
                      <td>
                        <strong className="rm-name">{b.customerName}</strong>
                        <span className="rm-sub">{b.phone}</span>
                      </td>
                      <td>{b.eventName}</td>
                      <td className="rm-nowrap">{b.endDate ? cqDateRange(b.eventDate, b.endDate) : formatDate(b.eventDate)}</td>
                      <td className="rm-c-act">
                        <button className="btn btn-sm btn-ghost rm-bell" onClick={() => setViewing({ booking: b, assigned: team.assigned.has(b.id) })} aria-label={`Team reminders for ${b.customerName}`}>
                          <i className="bi bi-bell" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination page={page} limit={LIMIT} total={list.data?.meta.total ?? 0} onPage={(p) => setUrl({ page: String(p) })} />
        </Card>
      )}
      {viewing && <TeamRemindersModal booking={viewing.booking} assigned={viewing.assigned} startAdding={viewing.adding} onClose={() => setViewing(null)} />}
      {picking && (
        <PickBookingModal
          title="Add reminder · choose a booking"
          needTeam
          onClose={() => setPicking(false)}
          onPick={(b) => {
            setPicking(false)
            setViewing({ booking: b, adding: true, assigned: true })
          }}
        />
      )}
    </div>
  )
}
