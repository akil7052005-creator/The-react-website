import { useQuery } from '@tanstack/react-query'
import { STAFF_ROLE_LABELS, type Paginated, type StaffDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useConfirm } from '../components/Modal'
import { RemindersBanner } from '../components/reminders/RemindersBanner'
import { useTeamDuties } from '../components/team/teamApi'
import { useRefreshReminders } from '../components/reminders/remindersApi'
import { StaffFormModal, StaffRemindersModal } from '../components/reminders/StaffModals'
import { TemplatesTab } from '../components/reminders/TemplatesTab'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'
import { toastError } from '../lib/query'
import { NAV_LABELS } from '../nav'
import { formatDate } from '../utils/format'

const PAGE_SIZES = ['10', '25', '50', '100']

/** /team-members (was Staff reminders, /reminders/staff): the studio's staff and their duty reminders on WhatsApp. */
function StaffReminders() {
  const [url, setUrl] = useUrlState({ tab: '', search: '', page: '1', limit: '10' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const [editing, setEditing] = useState<StaffDto | 'new' | null>(null)
  const [reminding, setReminding] = useState<StaffDto | null>(null)
  const confirm = useConfirm()
  const refresh = useRefreshReminders()
  const page = Math.max(1, Number(url.page) || 1)
  const limit = PAGE_SIZES.includes(url.limit) ? Number(url.limit) : 10
  const templatesTab = url.tab === 'templates'

  const list = useQuery({
    queryKey: ['reminders', 'staff', { search: url.search, page, limit }],
    queryFn: () => api.get<Paginated<StaffDto>>('/staff', { search: url.search, page, limit }),
    placeholderData: (prev) => prev,
    enabled: !templatesTab,
  })
  const rows = list.data?.data ?? []
  // Assign team on: a booking's team members also show it as an upcoming duty (the earlier one wins).
  const teamDuties = useTeamDuties(rows.map((s) => s.id))
  const dutyOf = (s: StaffDto) => {
    const t = teamDuties.get(s.id)
    if (!t) return s.upcomingDuty
    return !s.upcomingDuty || t.eventDate < s.upcomingDuty.eventDate ? { bookingId: t.bookingId, eventName: t.eventName, eventDate: t.eventDate } : s.upcomingDuty
  }
  const total = list.data?.meta.total ?? 0
  const from = (page - 1) * limit + 1

  const remove = (s: StaffDto) =>
    confirm({
      title: 'Delete this staff member?',
      message: `${s.name} will be removed and their scheduled reminders cancelled.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/staff/${s.id}`)
          await refresh()
          toast.success(`${s.name} deleted`)
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  const addButton = (
    <button className="btn btn-primary" onClick={() => setEditing('new')}>
      <i className="bi bi-plus-lg" /> Add staff
    </button>
  )

  return (
    <div className="stack rm-page">
      <PageHeader eyebrow="Team" title={NAV_LABELS.teamMembers} subtitle="Remind your photographers, videographers and team of their duty on WhatsApp." actions={templatesTab ? undefined : addButton} />
      <RemindersBanner />

      <div className="tabs rm-tabs" role="tablist" aria-label={NAV_LABELS.teamMembers}>
        <button role="tab" aria-selected={!templatesTab} className={!templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: '' })}>
          Staff
        </button>
        <button role="tab" aria-selected={templatesTab} className={templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: 'templates' })}>
          Templates
        </button>
      </div>

      {templatesTab ? (
        <Card title="Message templates" flush>
          <div className="rm-card-pad">
            <TemplatesTab audiences={['STAFF']} />
          </div>
        </Card>
      ) : (
        <Card title="Staff" flush>
          <div className="list-toolbar rm-toolbar">
            <label className="search">
              <i className="bi bi-search" />
              <input type="search" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search name or phone" />
            </label>
            <label className="rm-select">
              <select aria-label="Entries per page" value={String(limit)} onChange={(e) => setUrl({ limit: e.target.value })}>
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <span>per page</span>
            </label>
          </div>

          {list.isPending ? (
            <TableSkeleton rows={5} cols={6} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : rows.length === 0 ? (
            url.search ? (
              <EmptyState icon="search" title="No staff match" action={<button className="btn btn-ghost" onClick={() => setUrl({ search: '' })}>Clear search</button>} />
            ) : (
              <EmptyState icon="people" title="No staff yet" text="Add your team to send them duty reminders on WhatsApp." action={addButton} />
            )
          ) : (
            <div className="table-wrap">
              <table className="table rm-table" data-testid="staff-table">
                <thead>
                  <tr>
                    <th className="rm-c-sno">S.No</th>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>Role</th>
                    <th>Upcoming duty</th>
                    <th className="rm-c-act">Edit</th>
                    <th className="rm-c-act">Delete</th>
                    <th className="rm-c-act">Reminders</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s, i) => (
                    <tr key={s.id}>
                      <td className="rm-c-sno">{from + i}</td>
                      <td>
                        <strong className="rm-name">{s.name}</strong>
                      </td>
                      <td className="rm-nowrap">{s.phone}</td>
                      <td>{STAFF_ROLE_LABELS[s.role]}</td>
                      <td>
                        {dutyOf(s) ? (
                          <>
                            {dutyOf(s)!.eventName}
                            <span className="rm-sub">{formatDate(dutyOf(s)!.eventDate)}</span>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="rm-c-act">
                        <button className="icon-btn" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                          <i className="bi bi-pencil" />
                        </button>
                      </td>
                      <td className="rm-c-act">
                        <button className="icon-btn rm-danger" onClick={() => void remove(s)} aria-label={`Delete ${s.name}`}>
                          <i className="bi bi-trash" />
                        </button>
                      </td>
                      <td className="rm-c-act">
                        <button className="btn btn-sm btn-ghost rm-bell" onClick={() => setReminding(s)} aria-label={`Reminders for ${s.name}`}>
                          <i className="bi bi-bell" />
                          {s.scheduledReminders > 0 && <span className="rm-count">{s.scheduledReminders}</span>}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination page={page} limit={limit} total={total} onPage={(p) => setUrl({ page: String(p) })} />
        </Card>
      )}

      {editing && <StaffFormModal staff={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {reminding && <StaffRemindersModal staff={reminding} onClose={() => setReminding(null)} />}
    </div>
  )
}

export default StaffReminders
