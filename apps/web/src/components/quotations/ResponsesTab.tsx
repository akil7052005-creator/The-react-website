import { useMutation } from '@tanstack/react-query'
import { formatINR, QUOTATION_PAGE_SIZES, QUOTATION_STATUS_LABELS, quotationPrefill, type QuotationDto, type QuotationPrefill, type QuotationResponseDto, type QuotationResponseStatus } from '@weddyzone/shared'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useUrlState } from '../../hooks/useUrlState'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate } from '../../utils/format'
import { useNewBookingInvoice } from '../billing/NewBookingInvoice'
import { Modal, useConfirm } from '../Modal'
import { BookingFormModal } from '../reminders/BookingModals'
import { Card, EmptyState, ErrorState, Pagination, TableSkeleton } from '../ui'
import { phoneLabel, useQuotationResponses, useRefreshQuotations, waDigits } from './quotationsApi'

const SIZES = QUOTATION_PAGE_SIZES.map(String)
const STATUS_TONE: Record<QuotationResponseStatus, string> = { NEW: 'pill-warning', CONTACTED: 'pill-neutral', BOOKED: 'pill-success' }
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** "Traditional photography, Drone +2 more" */
function servicesText(list: string[]) {
  if (list.length <= 2) return list.join(', ')
  return `${list.slice(0, 2).join(', ')} +${list.length - 2} more`
}

function ResponseView({ r, onClose, onBook }: { r: QuotationResponseDto; onClose: () => void; onBook: () => void }) {
  return (
    <Modal open onClose={onClose} title={r.name} subtitle={`${r.quotationTitle} · ${shortDate(r.createdAt)}`} icon="file-earmark-text" size="md">
      <dl className="qt-view" data-testid="qt-response-view">
        <dt>Phone</dt>
        <dd>{phoneLabel(r.phone)}</dd>
        <dt>Event</dt>
        <dd>{r.event}</dd>
        <dt>Event date</dt>
        <dd>{formatDate(r.eventDate)}</dd>
        <dt>End date</dt>
        <dd>{r.endDate ? formatDate(r.endDate) : '—'}</dd>
        <dt>Location</dt>
        <dd>{r.location}</dd>
        <dt>Chosen services</dt>
        <dd>
          <ul>
            {r.services.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </dd>
        {r.items.length > 0 && (
          <>
            <dt>Items to be delivered</dt>
            <dd>
              <ul>
                {r.items.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>Total</dt>
        <dd>
          <strong>{formatINR(r.finalPricePaise)}</strong>
        </dd>
        <dt>Status</dt>
        <dd>
          <span className={`pill ${STATUS_TONE[r.status]}`}>{QUOTATION_STATUS_LABELS[r.status]}</span>
        </dd>
      </dl>
      <div className="qt-view-actions">
        <a className="btn btn-ghost" href={`/quotations/responses/${r.id}/print`} target="_blank" rel="noopener">
          <i className="bi bi-file-earmark-pdf" /> Download PDF
        </a>
        {r.status !== 'BOOKED' && (
          <button type="button" className="btn btn-primary" onClick={onBook}>
            <i className="bi bi-calendar-plus" /> Create booking
          </button>
        )}
      </div>
    </Modal>
  )
}

/** Quotations → Responses: what customers sent, newest first. */
export function ResponsesTab({ quotations }: { quotations: QuotationDto[] }) {
  const [url, setUrl] = useUrlState({ tab: 'responses', q: '', status: '', quotation: '', from: '', to: '', page: '1', limit: '10' })
  const page = Math.max(1, Number(url.page) || 1)
  const limit = SIZES.includes(url.limit) ? Number(url.limit) : 10
  const [search, setSearch] = useState(url.q)
  useEffect(() => {
    const t = setTimeout(() => search !== url.q && setUrl({ q: search, page: '1' }), 300)
    return () => clearTimeout(t)
  }, [search, url.q, setUrl])
  const list = useQuotationResponses({ page, limit, q: url.q || undefined, status: url.status || undefined, quotationId: url.quotation || undefined, from: url.from || undefined, to: url.to || undefined })
  const refresh = useRefreshQuotations()
  const confirm = useConfirm()
  const [viewing, setViewing] = useState<QuotationResponseDto | null>(null)
  const [booking, setBooking] = useState<QuotationPrefill | null>(null)
  // Create booking: the new booking's first invoice pops up, as after Add booking on the Bookings page.
  const newInvoice = useNewBookingInvoice()
  const rows = list.data?.data ?? []
  const filtered = Boolean(url.q || url.status || url.quotation || url.from || url.to)

  const status = useMutation({
    mutationFn: (v: { id: string; status: 'NEW' | 'CONTACTED' }) => api.patch<QuotationResponseDto>(`/quotation-responses/${v.id}/status`, { status: v.status }),
    onSuccess: async (r) => {
      await refresh()
      toast.success(`${r.name}: ${QUOTATION_STATUS_LABELS[r.status]}`)
    },
    onError: (e) => toastError(e),
  })

  const remove = (r: QuotationResponseDto) =>
    confirm({
      title: `Delete ${r.name}’s response?`,
      message: 'It is removed from Responses. A booking already made from it is not changed.',
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        try {
          await api.delete(`/quotation-responses/${r.id}`)
          await refresh()
          toast.success('Response deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  const book = (r: QuotationResponseDto) => {
    setViewing(null)
    setBooking(quotationPrefill(r))
  }

  return (
    <Card title="Responses" flush>
      <div className="list-toolbar qt-toolbar">
        <label className="qt-search">
          <i className="bi bi-search" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or phone" aria-label="Search name or phone" />
        </label>
        <select aria-label="Status" value={url.status} onChange={(e) => setUrl({ status: e.target.value, page: '1' })}>
          <option value="">All statuses</option>
          <option value="NEW">New</option>
          <option value="CONTACTED">Contacted</option>
          <option value="BOOKED">Booked</option>
        </select>
        <select aria-label="Quotation" value={url.quotation} onChange={(e) => setUrl({ quotation: e.target.value, page: '1' })}>
          <option value="">All quotations</option>
          {quotations.map((q) => (
            <option key={q.id} value={q.id}>
              {q.title}
            </option>
          ))}
        </select>
        <label className="ex-date">
          <span>From</span>
          <input type="date" value={url.from} max={url.to || undefined} onChange={(e) => setUrl({ from: e.target.value, page: '1' })} aria-label="From date" />
        </label>
        <label className="ex-date">
          <span>To</span>
          <input type="date" value={url.to} min={url.from || undefined} onChange={(e) => setUrl({ to: e.target.value, page: '1' })} aria-label="To date" />
        </label>
        <label className="ex-size">
          <select aria-label="Entries per page" value={String(limit)} onChange={(e) => setUrl({ limit: e.target.value, page: '1' })}>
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
            title="No responses match"
            text="Try another search, status, quotation or dates."
            action={
              <button
                className="btn btn-ghost"
                onClick={() => {
                  setSearch('')
                  setUrl({ q: '', status: '', quotation: '', from: '', to: '', page: '1' })
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState icon="inbox" title="No responses yet" text="Share a quotation link. When a customer fills it, their details appear here." />
        )
      ) : (
        <div className="pl-scroll">
          <table className="pl-table qt-table" data-testid="qt-responses-table">
            <thead>
              <tr>
                <th className="pl-c-sno">S.No</th>
                <th>Date</th>
                <th>Name</th>
                <th>Phone</th>
                <th>Event</th>
                <th>Event Date</th>
                <th>End Date</th>
                <th>Location</th>
                <th>Chosen services</th>
                <th className="qt-num">Total</th>
                <th>Status</th>
                <th className="pl-c-action">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const wa = waDigits(r.phone)
                return (
                  <tr key={r.id}>
                    <td className="pl-c-sno">{(page - 1) * limit + i + 1}</td>
                    <td className="qt-nowrap">{shortDate(r.createdAt)}</td>
                    <td>
                      <strong className="pl-name">{r.name}</strong>
                    </td>
                    <td className="qt-nowrap">{phoneLabel(r.phone)}</td>
                    <td>{r.event}</td>
                    <td className="qt-nowrap">{formatDate(r.eventDate)}</td>
                    <td className="qt-nowrap">{r.endDate ? formatDate(r.endDate) : '—'}</td>
                    <td>{r.location}</td>
                    <td title={r.services.join(', ')}>{servicesText(r.services)}</td>
                    <td className="qt-num">{formatINR(r.finalPricePaise)}</td>
                    <td>
                      {r.status === 'BOOKED' ? (
                        <span className={`pill ${STATUS_TONE.BOOKED}`}>Booked</span>
                      ) : (
                        <select
                          className={`qt-status ${STATUS_TONE[r.status]}`}
                          aria-label={`Status of ${r.name}’s response`}
                          value={r.status}
                          disabled={status.isPending}
                          onChange={(e) => status.mutate({ id: r.id, status: e.target.value as 'NEW' | 'CONTACTED' })}
                        >
                          <option value="NEW">New</option>
                          <option value="CONTACTED">Contacted</option>
                        </select>
                      )}
                    </td>
                    <td className="pl-c-action">
                      <div className="pl-actions qt-actions">
                        <button type="button" className="pl-act manage" onClick={() => setViewing(r)} aria-label={`View ${r.name}’s response`}>
                          <i className="bi bi-eye" /> View
                        </button>
                        {r.status !== 'BOOKED' && (
                          <button type="button" className="pl-act manage" onClick={() => book(r)} aria-label={`Create booking for ${r.name}`}>
                            <i className="bi bi-calendar-plus" /> Create booking
                          </button>
                        )}
                        <a className="pl-act" href={`tel:${r.phone}`} aria-label={`Call ${r.name}`}>
                          <i className="bi bi-telephone" /> Call
                        </a>
                        {wa && (
                          <a className="pl-act" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${r.name}`}>
                            <i className="bi bi-whatsapp" /> WhatsApp
                          </a>
                        )}
                        <button type="button" className="pl-act delete" onClick={() => void remove(r)} aria-label={`Delete ${r.name}’s response`}>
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
      {list.data && <Pagination page={page} limit={limit} total={list.data.meta.total} onPage={(p) => setUrl({ page: String(p) })} />}

      {viewing && <ResponseView r={viewing} onClose={() => setViewing(null)} onBook={() => book(viewing)} />}
      {booking && (
        <BookingFormModal
          bookingId={null}
          quotationPrefill={booking}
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
