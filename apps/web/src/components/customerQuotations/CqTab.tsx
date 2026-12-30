import { useMutation } from '@tanstack/react-query'
import { CQ_PAGE_SIZES, CQ_STATUS_LABELS, formatINR, type CqStatus, type CustomerQuotationDetailDto, type CustomerQuotationDto } from '@weddyzone/shared'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useUrlState } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate } from '../../utils/format'
import { useNewBookingInvoice } from '../billing/NewBookingInvoice'
import { useConfirm } from '../Modal'
import { BookingFormModal } from '../reminders/BookingModals'
import { Card, EmptyState, ErrorState, Pagination, Spinner, TableSkeleton } from '../ui'
import { generateCq, useCqList, useRefreshCq } from './cqApi'
import { CqFormatDesigner } from './CqFormatDesigner'
import { CqFormModal } from './CqForm'
import { CqSendModal } from './CqSendModal'

const SIZES = CQ_PAGE_SIZES.map(String)
const TONE: Record<CqStatus, string> = { DRAFT: 'pill-neutral', SENT: 'pill-warning', ACCEPTED: 'pill-success', DECLINED: 'pill-danger' }
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const phone = (p: string) => {
  const d = p.replace(/^\+91/, '')
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : p
}

/** Quotations → Customer quotations: quotations made for one customer and sent as an image. */
export function CqTab() {
  const [url, setUrl] = useUrlState({ tab: 'customer', cq: '', cqStatus: '', cqFrom: '', cqTo: '', cqPage: '1', cqLimit: '10' })
  const page = Math.max(1, Number(url.cqPage) || 1)
  const limit = SIZES.includes(url.cqLimit) ? Number(url.cqLimit) : 10
  const [search, setSearch] = useState(url.cq)
  useEffect(() => {
    const t = setTimeout(() => search !== url.cq && setUrl({ cq: search, cqPage: '1' }), 300)
    return () => clearTimeout(t)
  }, [search, url.cq, setUrl])
  const list = useCqList({ page, limit, q: url.cq || undefined, status: url.cqStatus || undefined, from: url.cqFrom || undefined, to: url.cqTo || undefined })
  const refresh = useRefreshCq()
  const confirm = useConfirm()
  const [form, setForm] = useState<CustomerQuotationDetailDto | 'new' | null>(null)
  const [sending, setSending] = useState<CustomerQuotationDetailDto | null>(null)
  const [booking, setBooking] = useState<CustomerQuotationDto | null>(null)
  const [designing, setDesigning] = useState(false)
  // Create booking: the new booking's first invoice pops up, as after Add booking on the Bookings page.
  const newInvoice = useNewBookingInvoice()
  const [working, setWorking] = useState<string | null>(null)
  const rows = list.data?.data ?? []
  const filtered = Boolean(url.cq || url.cqStatus || url.cqFrom || url.cqTo)

  const load = (id: string) => api.get<CustomerQuotationDetailDto>(`/customer-quotations/${id}`)
  const act = async (id: string, what: string, fn: () => Promise<void>) => {
    setWorking(`${id}:${what}`)
    try {
      await fn()
    } catch (e) {
      toastError(e)
    } finally {
      setWorking(null)
    }
  }

  const view = (q: CustomerQuotationDto) =>
    act(q.id, 'view', async () => {
      const d = await load(q.id)
      if (d.versions.length) setSending(d)
      else setForm(d)
    })
  const edit = (q: CustomerQuotationDto) => act(q.id, 'edit', async () => setForm(await load(q.id)))
  const resend = (q: CustomerQuotationDto) =>
    act(q.id, 'resend', async () => {
      const d = await generateCq(q.id)
      await refresh()
      setSending(d)
    })
  const duplicate = useMutation({
    mutationFn: (q: CustomerQuotationDto) => api.post<CustomerQuotationDetailDto>(`/customer-quotations/${q.id}/duplicate`),
    onSuccess: async (d) => {
      await refresh()
      toast.success(`Copied as ${d.number} (draft)`)
      setForm(d)
    },
    onError: (e) => toastError(e),
  })
  const status = useMutation({
    mutationFn: (v: { id: string; status: 'ACCEPTED' | 'DECLINED' }) => api.patch<CustomerQuotationDetailDto>(`/customer-quotations/${v.id}/status`, { status: v.status }),
    onSuccess: async (d) => {
      await refresh()
      toast.success(`${d.number}: ${CQ_STATUS_LABELS[d.status]}`)
    },
    onError: (e) => toastError(e),
  })
  const remove = (q: CustomerQuotationDto) =>
    confirm({
      title: `Delete ${q.number}?`,
      message: `${q.customerName}’s quotation is removed from this list. Images already sent stay with the customer.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        try {
          await api.delete(`/customer-quotations/${q.id}`)
          await refresh()
          toast.success('Quotation deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  return (
    <Card
      title="Customer quotations"
      flush
      action={
        <div className="cq-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDesigning(true)}>
            <i className="bi bi-palette" aria-hidden="true" /> Customize format
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm('new')}>
            <i className="bi bi-plus-lg" aria-hidden="true" /> New customer quotation
          </button>
        </div>
      }
    >
      <div className="list-toolbar qt-toolbar">
        <label className="qt-search">
          <i className="bi bi-search" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone or number" aria-label="Search name, phone or number" />
        </label>
        <select aria-label="Status" value={url.cqStatus} onChange={(e) => setUrl({ cqStatus: e.target.value, cqPage: '1' })}>
          <option value="">All statuses</option>
          {(['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED'] as const).map((s) => (
            <option key={s} value={s}>
              {CQ_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <label className="ex-date">
          <span>From</span>
          <input type="date" value={url.cqFrom} max={url.cqTo || undefined} onChange={(e) => setUrl({ cqFrom: e.target.value, cqPage: '1' })} aria-label="From date" />
        </label>
        <label className="ex-date">
          <span>To</span>
          <input type="date" value={url.cqTo} min={url.cqFrom || undefined} onChange={(e) => setUrl({ cqTo: e.target.value, cqPage: '1' })} aria-label="To date" />
        </label>
        <label className="ex-size">
          <select aria-label="Entries per page" value={String(limit)} onChange={(e) => setUrl({ cqLimit: e.target.value, cqPage: '1' })}>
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
        <TableSkeleton rows={5} cols={10} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon="search"
            title="No quotations match"
            text="Try another search, status or dates."
            action={
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setSearch('')
                  setUrl({ cq: '', cqStatus: '', cqFrom: '', cqTo: '', cqPage: '1' })
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon="file-earmark-image"
            title="No customer quotations yet"
            text="Make a quotation for one customer and send it as an image on WhatsApp."
            action={
              <button className="btn btn-primary" onClick={() => setForm('new')}>
                <i className="bi bi-plus-lg" /> New customer quotation
              </button>
            }
          />
        )
      ) : (
        <div className="pl-scroll">
          <table className="pl-table qt-table" data-testid="cq-table">
            <thead>
              <tr>
                <th className="pl-c-sno">S.No</th>
                <th>No.</th>
                <th>Date</th>
                <th>Customer</th>
                <th>Phone</th>
                <th>Event</th>
                <th>Event Date</th>
                <th className="qt-num">Total</th>
                <th>Status</th>
                <th className="pl-c-action">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((q, i) => {
                const busy = (w: string) => working === `${q.id}:${w}`
                return (
                  <tr key={q.id}>
                    <td className="pl-c-sno">{(page - 1) * limit + i + 1}</td>
                    <td className="qt-nowrap">
                      <strong>{q.number}</strong>
                      {q.currentVersion > 1 && <span className="qt-sub">v{q.currentVersion}</span>}
                    </td>
                    <td className="qt-nowrap">{shortDate(q.createdAt)}</td>
                    <td>
                      <strong className="pl-name">{q.customerName}</strong>
                    </td>
                    <td className="qt-nowrap">{phone(q.phone)}</td>
                    <td>
                      {q.event}
                      {q.extraEvents.length > 0 && <span className="qt-sub">+{q.extraEvents.length} more {q.extraEvents.length === 1 ? 'event' : 'events'}</span>}
                    </td>
                    <td className="qt-nowrap">{formatDate(q.eventDate)}</td>
                    <td className="qt-num">{formatINR(q.finalPricePaise)}</td>
                    <td>
                      <span className={`pill ${TONE[q.status]}`}>{CQ_STATUS_LABELS[q.status]}</span>
                      {q.bookingId && <span className="qt-sub">Booked</span>}
                    </td>
                    <td className="pl-c-action">
                      <div className="pl-actions qt-actions">
                        <button type="button" className="pl-act manage" onClick={() => void view(q)} disabled={busy('view')} aria-label={`View ${q.number}`}>
                          {busy('view') ? <Spinner size={12} /> : <i className="bi bi-eye" />} View
                        </button>
                        <button type="button" className="pl-act" onClick={() => void edit(q)} disabled={busy('edit')} aria-label={`Edit ${q.number}`}>
                          <i className="bi bi-pencil" /> Edit
                        </button>
                        <button type="button" className="pl-act" onClick={() => duplicate.mutate(q)} disabled={duplicate.isPending} aria-label={`Duplicate ${q.number}`}>
                          <i className="bi bi-copy" /> Duplicate
                        </button>
                        {q.currentVersion > 0 && (
                          <button type="button" className="pl-act" onClick={() => void resend(q)} disabled={busy('resend')} aria-label={`Resend ${q.number}`}>
                            {busy('resend') ? <Spinner size={12} /> : <i className="bi bi-send" />} Resend
                          </button>
                        )}
                        {q.status !== 'ACCEPTED' && (
                          <button type="button" className="pl-act" onClick={() => status.mutate({ id: q.id, status: 'ACCEPTED' })} disabled={status.isPending} aria-label={`Mark ${q.number} accepted`}>
                            <i className="bi bi-check2-circle" /> Accepted
                          </button>
                        )}
                        {q.status !== 'DECLINED' && !q.bookingId && (
                          <button type="button" className="pl-act" onClick={() => status.mutate({ id: q.id, status: 'DECLINED' })} disabled={status.isPending} aria-label={`Mark ${q.number} declined`}>
                            <i className="bi bi-x-circle" /> Declined
                          </button>
                        )}
                        {q.status === 'ACCEPTED' && !q.bookingId && (
                          <button type="button" className="pl-act manage" onClick={() => setBooking(q)} aria-label={`Create booking from ${q.number}`}>
                            <i className="bi bi-calendar-plus" /> Create booking
                          </button>
                        )}
                        <button type="button" className="pl-act delete" onClick={() => void remove(q)} aria-label={`Delete ${q.number}`}>
                          <i className="bi bi-trash" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pagination page={page} limit={limit} total={list.data.meta.total} onPage={(p) => setUrl({ cqPage: String(p) })} />}

      {form && (
        <CqFormModal
          quotation={form === 'new' ? null : form}
          onClose={() => setForm(null)}
          onGenerated={(d) => {
            setForm(null)
            setSending(d)
          }}
        />
      )}
      {sending && <CqSendModal quotation={sending} onClose={() => setSending(null)} />}
      {designing && <CqFormatDesigner onClose={() => setDesigning(false)} />}
      {booking && (
        <BookingFormModal
          bookingId={null}
          customerQuotation={{
            id: booking.id,
            number: booking.number,
            customerName: booking.customerName,
            phone: booking.phone.replace(/^\+91/, ''),
            eventName: booking.event,
            location: booking.location || null,
            eventDate: booking.eventDate,
            endDate: booking.endDate,
            orderPrice: booking.finalPricePaise / 100,
          }}
          onClose={() => {
            setBooking(null)
            void refresh()
          }}
          onCreated={(b) => void newInvoice.show(b)}
        />
      )}
      {newInvoice.modals}
    </Card>
  )
}
