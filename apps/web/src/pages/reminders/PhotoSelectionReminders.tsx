import { useQuery } from '@tanstack/react-query'
import type { Paginated, SelectionDto } from '@weddyzone/shared'
import { useState } from 'react'
import { RemindersBanner } from '../../components/reminders/RemindersBanner'
import { istDateLabel } from '../../components/reminders/remindersApi'
import { SelectionAutoReminderCard, SelectionReminderButton, SelectionReminderModal } from '../../components/reminders/SelectionReminder'
import { PickProjectModal } from '../../components/reminders/PickModals'
import { TemplatesTab } from '../../components/reminders/TemplatesTab'
import { SelectionStatusPill } from '../../components/selection/SelectionStatusPill'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '../../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { NAV_LABELS } from '../../nav'
import { formatDate } from '../../utils/format'

const LIMIT = 10

/**
 * Reminders → Photo Selection: every project with its Reminder (the same popup as on Photo Selection: "select
 * your photos" before, editing updates after the customer submits, and its history), and the automatic
 * selection reminder setting. Templates: the Photo selection templates ("After delivery" is on the Customer tab).
 */
export default function PhotoSelectionReminders() {
  const [url, setUrl] = useUrlState({ tab: '', search: '', page: '1' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const page = Math.max(1, Number(url.page) || 1)
  const templatesTab = url.tab === 'templates'
  const list = useQuery({
    queryKey: ['selections', { search: url.search, status: '', page, sort: '', limit: LIMIT }],
    queryFn: () => api.get<Paginated<SelectionDto>>('/selections', { search: url.search, page, limit: LIMIT }),
    placeholderData: (prev) => prev,
    enabled: !templatesTab,
  })
  const rows = list.data?.data ?? []
  const [open, setOpen] = useState<SelectionDto | null>(null)
  const [picking, setPicking] = useState(false)

  return (
    <div className="stack rm-page">
      <PageHeader
        eyebrow={NAV_LABELS.reminders}
        title="Photo Selection reminders"
        subtitle="Remind customers to select their photos, and send updates after they submit, on WhatsApp."
        actions={
          templatesTab ? undefined : (
            // A one-off reminder for a project: choose it, then the project's Reminder popup (its form and history).
            <button className="btn btn-primary" onClick={() => setPicking(true)}>
              <i className="bi bi-bell" /> Add reminder
            </button>
          )
        }
      />
      <RemindersBanner />
      <div className="tabs rm-tabs" role="tablist" aria-label="Photo Selection reminders">
        <button role="tab" aria-selected={!templatesTab} className={!templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: '' })}>
          Projects
        </button>
        <button role="tab" aria-selected={templatesTab} className={templatesTab ? 'on' : ''} onClick={() => setUrl({ tab: 'templates' })}>
          Templates
        </button>
      </div>
      {templatesTab ? (
        <Card title="Message templates" flush>
          <div className="rm-card-pad">
            <TemplatesTab audiences={['PHOTO_SELECTION']} />
          </div>
        </Card>
      ) : (
        <>
          <SelectionAutoReminderCard />
          <Card title="Projects" flush>
            <div className="list-toolbar rm-toolbar">
              <label className="search">
                <i className="bi bi-search" />
                <input type="search" placeholder="Search name, phone or event" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search projects" />
              </label>
            </div>
            {list.isPending ? (
              <TableSkeleton rows={5} cols={6} />
            ) : list.isError ? (
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : rows.length === 0 ? (
              <EmptyState icon="images" title={url.search ? 'No projects match' : 'No projects yet'} text={url.search ? 'Try another name, phone or event.' : 'Projects you make in Photo Selection show here, each with its reminders.'} />
            ) : (
              <div className="table-wrap">
                <table className="table rm-table" data-testid="selection-reminders-table">
                  <thead>
                    <tr>
                      <th className="rm-c-sno">S.No</th>
                      <th>Name</th>
                      <th>Event</th>
                      <th>Status</th>
                      <th>Last reminded</th>
                      <th className="rm-c-act">Reminder</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s, i) => (
                      <tr key={s.id}>
                        <td className="rm-c-sno">{(page - 1) * LIMIT + i + 1}</td>
                        <td>
                          <strong className="rm-name">{s.client.name}</strong>
                          {s.client.phone && <span className="rm-sub">{s.client.phone}</span>}
                        </td>
                        <td>
                          {s.event.title}
                          {s.eventDate && <span className="rm-sub">{formatDate(s.eventDate)}</span>}
                        </td>
                        <td>
                          <SelectionStatusPill selection={s} className="pl-status" />
                        </td>
                        <td className="rm-nowrap">{s.lastRemindedAt ? istDateLabel(s.lastRemindedAt) : '—'}</td>
                        <td className="rm-c-act">
                          <SelectionReminderButton s={s} onOpen={setOpen} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination page={page} limit={LIMIT} total={list.data?.meta.total ?? 0} onPage={(p) => setUrl({ page: String(p) })} />
          </Card>
        </>
      )}
      {open && <SelectionReminderModal key={open.id} selection={open} onClose={() => setOpen(null)} />}
      {picking && (
        <PickProjectModal
          title="Add reminder · choose a project"
          onClose={() => setPicking(false)}
          onPick={(s) => {
            setPicking(false)
            setOpen(s)
          }}
        />
      )}
    </div>
  )
}
