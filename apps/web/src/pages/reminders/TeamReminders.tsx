import { useQuery } from '@tanstack/react-query'
import { cqDateRange, type BookingDto, type Paginated } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { StudioDefaults } from '../../components/defaultTemplates/StudioDefaults'
import { Modal } from '../../components/Modal'
import { RemindersBanner } from '../../components/reminders/RemindersBanner'
import { BookingTeamSection } from '../../components/team/TeamMessages'
import { useTeamAssignments, useTeamLive } from '../../components/team/teamApi'
import { TeamTemplates } from '../../components/team/TeamTemplates'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '../../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { NAV_LABELS, REMINDERS } from '../../nav'
import { formatDate } from '../../utils/format'

const LIMIT = 10

/**
 * Reminders → Team (Assign team on): each booking's on-the-spot team messages, to the customer, the Captain
 * and the members, with Send on WhatsApp for those not sent yet. The same team section as in a booking's
 * Reminders popup, listed by booking. Templates: the Team templates (to the Captain and team members, with
 * On, Timing and Sending like the other tabs) and the team messages' wording.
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
  const team = useTeamAssignments(rows.map((b) => b.id))
  const [viewing, setViewing] = useState<BookingDto | null>(null)
  if (!live) return <Navigate to={REMINDERS.customer} replace />

  return (
    <div className="stack rm-page">
      <PageHeader eyebrow={NAV_LABELS.reminders} title="Team reminders" subtitle="The messages sent to the customer, the Captain and the team when you assign a team to a booking." />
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
            <EmptyState icon="people" title={url.search ? 'No bookings match' : 'No bookings yet'} text={url.search ? 'Try another name or phone.' : 'Assign a team to a booking and its messages show here.'} />
          ) : (
            <div className="table-wrap">
              <table className="table rm-table" data-testid="team-reminders-table">
                <thead>
                  <tr>
                    <th className="rm-c-sno">S.No</th>
                    <th>Name</th>
                    <th>Event</th>
                    <th>Event Date</th>
                    <th className="rm-c-act">Team</th>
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
                        {team.assigned.has(b.id) ? (
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setViewing(b)} aria-label={`Team messages for ${b.customerName}`}>
                            <i className="bi bi-chat-dots" aria-hidden="true" /> Messages
                          </button>
                        ) : (
                          <span className="muted">No team yet</span>
                        )}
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
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title={`Team messages · ${viewing.customerName}`} subtitle={`${viewing.eventName}, ${formatDate(viewing.eventDate)}`} icon="people" size="xl" className="rm-modal">
          <BookingTeamSection booking={viewing} assigned />
        </Modal>
      )}
    </div>
  )
}
