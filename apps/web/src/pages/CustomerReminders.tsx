import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BOOKING_PAY_STATUS_LABELS, BOOKING_PAY_STATUSES, cqDateRange, type BookingDto, type BookingInvoiceDto, type InvoiceDto, type Paginated } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { useBookingInvoices } from '../components/billing/bookingInvoiceApi'
import { BookingInvoiceModal } from '../components/billing/BookingInvoiceModal'
import { BookingInvoiceUpdateModal } from '../components/billing/BookingInvoiceUpdateModal'
import { useMe } from '../auth/AuthProvider'
import { makeFirstInvoice } from '../components/billing/firstBookingInvoice'
import { InvoiceDetailModal, RecordPaymentModal, refreshInvoices } from '../components/billing/InvoiceDialogs'
import { useConfirm } from '../components/Modal'
import { BookingFormModal, BookingRemindersModal, BookingStatusPill } from '../components/reminders/BookingModals'
import { RemindersBanner } from '../components/reminders/RemindersBanner'
import { useRefreshReminders } from '../components/reminders/remindersApi'
import { TemplatesTab } from '../components/reminders/TemplatesTab'
import { AssignTeamModal } from '../components/team/AssignTeamModal'
import { useTeamAssignments } from '../components/team/teamApi'
import { TeamTemplates } from '../components/team/TeamTemplates'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, TableSkeleton } from '../components/ui'
import { useDebouncedUrlSearch, useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'
import { toastError } from '../lib/query'
import { formatDate, formatMoney } from '../utils/format'

const PAGE_SIZES = ['10', '25', '50', '100']

/** /reminders/customers: bookings (customer, event, order price, payments) and their WhatsApp reminders. */
function CustomerReminders() {
  const [url, setUrl] = useUrlState({ tab: '', search: '', status: '', page: '1', limit: '10' })
  const [search, setSearch] = useDebouncedUrlSearch(url.search, (v) => setUrl({ search: v }))
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [reminding, setReminding] = useState<BookingDto | null>(null)
  const confirm = useConfirm()
  const refresh = useRefreshReminders()
  const page = Math.max(1, Number(url.page) || 1)
  const limit = PAGE_SIZES.includes(url.limit) ? Number(url.limit) : 10
  const templatesTab = url.tab === 'templates'

  const list = useQuery({
    queryKey: ['reminders', 'bookings', { search: url.search, status: url.status, page, limit }],
    queryFn: () => api.get<Paginated<BookingDto>>('/bookings', { search: url.search, status: url.status, page, limit }),
    placeholderData: (prev) => prev,
    enabled: !templatesTab,
  })
  const rows = list.data?.data ?? []
  const total = list.data?.meta.total ?? 0
  // Assign team (off unless ASSIGN_TEAM_ENABLED): the Team column, with Reminders before Edit and Delete.
  const team = useTeamAssignments(rows.map((b) => b.id))
  const [assigning, setAssigning] = useState<BookingDto | null>(null)
  // The Invoice column (just before Reminders): create one from the booking, or view it.
  const invoices = useBookingInvoices(rows.map((b) => b.id))
  const [invoicing, setInvoicing] = useState<BookingDto | null>(null)
  const [viewingInvoice, setViewingInvoice] = useState<string | null>(null)
  const [paying, setPaying] = useState<InvoiceDto | null>(null)
  const [updating, setUpdating] = useState<{ booking: BookingDto; invoice: BookingInvoiceDto } | null>(null)
  // Add booking: the new booking's first invoice is made at once and shown once, ready to send (never again after).
  const { studio } = useMe()
  const qc = useQueryClient()
  const [freshInvoice, setFreshInvoice] = useState<string | null>(null)
  const invoiceNewBooking = async (b: BookingDto) => {
    const inv = await makeFirstInvoice(b, studio.stateCode)
    // Not enough to make a valid invoice (no studio state, no price) or it failed: as before, Create stays in the table.
    if (!inv) return
    refreshInvoices(qc)
    setFreshInvoice(inv.id)
  }
  const from = (page - 1) * limit + 1
  const filtered = Boolean(url.search || url.status)

  const remove = (b: BookingDto) =>
    confirm({
      title: 'Delete this booking?',
      message: `${b.customerName}'s ${b.eventName} booking will be deleted and its scheduled reminders cancelled.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/bookings/${b.id}`)
          await refresh()
          toast.success('Booking deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  const remindersCell = (b: BookingDto) => (
    <td className="rm-c-act">
      <button className="btn btn-sm btn-ghost rm-bell" onClick={() => setReminding(b)} aria-label={`Reminders for ${b.customerName}`}>
        <i className="bi bi-bell" />
        {b.scheduledReminders > 0 && <span className="rm-count">{b.scheduledReminders}</span>}
      </button>
    </td>
  )

  const invoiceCell = (b: BookingDto) => {
    const invoice = invoices.byBooking.get(b.id)
    return (
      <td className="rm-c-act">
        {invoice ? (
          <span className="rm-inv-actions">
            <button className="btn btn-sm btn-ghost" onClick={() => setViewingInvoice(invoice.invoiceId)} title={invoice.number} aria-label={`View invoice ${invoice.number} for ${b.customerName}`}>
              <i className="bi bi-eye" aria-hidden="true" /> View
            </button>
            <span className="rm-inv-sep" aria-hidden="true">
              |
            </span>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => setUpdating({ booking: b, invoice })}
              disabled={invoice.status === 'PAID'}
              title={invoice.status === 'PAID' ? `${invoice.number} is fully paid` : 'Add a payment received: makes the next invoice'}
              aria-label={`Update invoice for ${b.customerName}`}
            >
              <i className="bi bi-cash-coin" aria-hidden="true" /> Update
            </button>
          </span>
        ) : (
          <button className="btn btn-sm btn-ghost" onClick={() => setInvoicing(b)} disabled={!invoices.ready} aria-label={`Create invoice for ${b.customerName}`}>
            <i className="bi bi-receipt" aria-hidden="true" /> Create
          </button>
        )}
      </td>
    )
  }

  const addButton = (
    <button className="btn btn-primary" onClick={() => setEditing('new')}>
      <i className="bi bi-plus-lg" /> Add booking
    </button>
  )

  return (
    <div className="stack rm-page">
      <PageHeader eyebrow="Bookings & Reminders" title="Customer reminders" subtitle="Bookings and their payment and event reminders, sent on WhatsApp." actions={templatesTab ? undefined : addButton} />
      <RemindersBanner />

      <div className="tabs rm-tabs" role="tablist" aria-label="Customer reminders">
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
            <TemplatesTab audiences={['CUSTOMER', 'PHOTO_SELECTION']} />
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
            <label className="rm-select">
              <select aria-label="Status" value={url.status} onChange={(e) => setUrl({ status: e.target.value })}>
                <option value="">All statuses</option>
                {BOOKING_PAY_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {BOOKING_PAY_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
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
            <TableSkeleton rows={5} cols={8} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : rows.length === 0 ? (
            filtered ? (
              <EmptyState
                icon="search"
                title="No bookings match"
                text="Try another name, phone or status."
                action={
                  <button className="btn btn-ghost" onClick={() => setUrl({ search: '', status: '' })}>
                    Clear filters
                  </button>
                }
              />
            ) : (
              <EmptyState icon="calendar-heart" title="No bookings yet" text="Add a booking to send payment and event reminders on WhatsApp." action={addButton} />
            )
          ) : (
            <div className="table-wrap">
              <table className="table rm-table" data-testid="bookings-table">
                <thead>
                  <tr>
                    <th className="rm-c-sno">S.No</th>
                    <th>Date</th>
                    <th>Name</th>
                    <th>Event</th>
                    <th>Event Date</th>
                    <th>Status</th>
                    <th className="num">Due</th>
                    <th className="num">Order Price</th>
                    {team.live && <th className="rm-c-act">Team</th>}
                    {team.live && <th className="rm-c-act">Invoice</th>}
                    {team.live && <th className="rm-c-act">Reminders</th>}
                    <th className="rm-c-act">Edit</th>
                    <th className="rm-c-act">Delete</th>
                    {!team.live && <th className="rm-c-act">Invoice</th>}
                    {!team.live && <th className="rm-c-act">Reminders</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b, i) => (
                    <tr key={b.id}>
                      <td className="rm-c-sno">{from + i}</td>
                      <td className="rm-nowrap">{formatDate(b.bookingDate)}</td>
                      <td>
                        <strong className="rm-name">{b.customerName}</strong>
                        <span className="rm-sub">{b.phone}</span>
                      </td>
                      <td>
                        {b.eventName}
                        {b.location && <span className="rm-sub">{b.location}</span>}
                      </td>
                      <td className="rm-nowrap">{b.endDate ? cqDateRange(b.eventDate, b.endDate) : formatDate(b.eventDate)}</td>
                      <td>
                        <BookingStatusPill status={b.status} />
                      </td>
                      <td className="num rm-nowrap">{formatMoney(b.duePaise)}</td>
                      <td className="num rm-nowrap">{formatMoney(b.orderPricePaise)}</td>
                      {team.live && (
                        <td className="rm-c-act">
                          {team.assigned.has(b.id) ? (
                            <button className="pill pill-success tm-assigned" onClick={() => setAssigning(b)} aria-label={`View assigned team for ${b.customerName}`}>
                              Assigned ✓
                            </button>
                          ) : (
                            <button className="btn btn-sm tm-assign" onClick={() => setAssigning(b)} aria-label={`Assign team for ${b.customerName}`}>
                              Assign
                            </button>
                          )}
                        </td>
                      )}
                      {team.live && invoiceCell(b)}
                      {team.live && remindersCell(b)}
                      <td className="rm-c-act">
                        <button className="icon-btn" onClick={() => setEditing(b.id)} aria-label={`Edit booking for ${b.customerName}`}>
                          <i className="bi bi-pencil" />
                        </button>
                      </td>
                      <td className="rm-c-act">
                        <button className="icon-btn rm-danger" onClick={() => void remove(b)} aria-label={`Delete booking for ${b.customerName}`}>
                          <i className="bi bi-trash" />
                        </button>
                      </td>
                      {!team.live && invoiceCell(b)}
                      {!team.live && remindersCell(b)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination page={page} limit={limit} total={total} onPage={(p) => setUrl({ page: String(p) })} />
        </Card>
      )}

      {editing && <BookingFormModal bookingId={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onCreated={(b) => void invoiceNewBooking(b)} />}
      {reminding && <BookingRemindersModal booking={rows.find((b) => b.id === reminding.id) ?? reminding} onClose={() => setReminding(null)} teamAssigned={team.assigned.has(reminding.id)} />}
      {assigning && <AssignTeamModal booking={assigning} assigned={team.assigned.has(assigning.id)} onClose={() => setAssigning(null)} />}
      {invoicing && (
        <BookingInvoiceModal
          booking={invoicing}
          onClose={() => setInvoicing(null)}
          onCreated={(id) => {
            setInvoicing(null)
            setViewingInvoice(id)
          }}
        />
      )}
      {updating && (
        <BookingInvoiceUpdateModal
          booking={rows.find((b) => b.id === updating.booking.id) ?? updating.booking}
          invoice={updating.invoice}
          onClose={() => setUpdating(null)}
          onUpdated={(id) => {
            setUpdating(null)
            setViewingInvoice(id)
          }}
        />
      )}
      <InvoiceDetailModal id={viewingInvoice} onClose={() => setViewingInvoice(null)} onPay={setPaying} />
      <InvoiceDetailModal id={freshInvoice} onClose={() => setFreshInvoice(null)} onPay={setPaying} fresh />
      <RecordPaymentModal invoice={paying} onClose={() => setPaying(null)} />
    </div>
  )
}

export default CustomerReminders
