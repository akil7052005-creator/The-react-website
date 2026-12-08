import { useQuery } from '@tanstack/react-query'
import { formatINR, type QuotationDto } from '@weddyzone/shared'
import { useEffect } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { phoneLabel, useQuotationDefaults, useQuotationResponse, useQuotationsLive } from '../components/quotations/quotationsApi'
import { CardSkeleton, EmptyState, ErrorState } from '../components/ui'
import { api, isApiError } from '../lib/api'
import { BOOKING_QUOTATION } from '../nav'
import { formatDate } from '../utils/format'

/** A customer's quotation response, printable. "Print / Save as PDF" uses the browser's print dialog. */
export default function QuotationResponsePrint() {
  const live = useQuotationsLive()
  const { id = '' } = useParams()
  const r = useQuotationResponse(id)
  const d = useQuotationDefaults()
  // The quotation's own contact details (a deleted quotation falls back to Settings).
  const q = useQuery({ queryKey: ['quotations', 'one', r.data?.quotationId], queryFn: () => api.get<QuotationDto>(`/quotations/${r.data!.quotationId}`), enabled: Boolean(r.data), retry: false })
  const res = r.data

  useEffect(() => {
    if (res) document.title = `Quotation · ${res.name}`
  }, [res])

  if (!live) return <Navigate to="/" replace />
  if (r.isPending || d.isPending || (res && q.isPending)) {
    return (
      <div className="print-shell">
        <CardSkeleton rows={10} />
      </div>
    )
  }
  if (r.isError || !res || d.isError) {
    return (
      <div className="print-shell">
        <div className="card">
          {isApiError(r.error) && r.error.status === 404 ? (
            <EmptyState icon="file-earmark-text" title="Response not found" text="It may have been deleted." action={<Link to={`${BOOKING_QUOTATION.quotation}?tab=responses`} className="btn btn-primary">Back to responses</Link>} />
          ) : (
            <ErrorState error={r.error ?? d.error} onRetry={() => void r.refetch()} />
          )}
        </div>
      </div>
    )
  }

  const studioName = d.data.studioName
  const c = q.data?.contact ?? d.data.contact
  return (
    <div className="print-shell">
      <div className="print-toolbar no-print">
        <Link to={`${BOOKING_QUOTATION.quotation}?tab=responses`} className="btn btn-ghost">
          <i className="bi bi-arrow-left" /> Back to responses
        </Link>
        <button className="btn btn-primary" onClick={() => window.print()}>
          <i className="bi bi-printer" /> Print / Save as PDF
        </button>
      </div>

      <article className="qt-sheet" aria-label={`Quotation for ${res.name}`}>
        <header className="qt-sheet-head">
          <h1>{studioName}</h1>
          <p className="qt-sheet-kicker">Quotation</p>
          <h2>{res.quotationTitle}</h2>
        </header>

        <dl className="qt-sheet-meta">
          <div>
            <dt>Customer</dt>
            <dd>{res.name}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{phoneLabel(res.phone)}</dd>
          </div>
          <div>
            <dt>Event</dt>
            <dd>{res.event}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>
              {formatDate(res.eventDate)}
              {res.endDate ? ` – ${formatDate(res.endDate)}` : ''}
            </dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>{res.location}</dd>
          </div>
          <div>
            <dt>Requested on</dt>
            <dd>{new Date(res.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}</dd>
          </div>
        </dl>

        <section>
          <h3>Services</h3>
          <ol className="qt-sheet-list">
            {res.services.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </section>

        {res.items.length > 0 && (
          <section>
            <h3>Items to be delivered</h3>
            <ul className="qt-sheet-list">
              {res.items.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </section>
        )}

        <p className="qt-sheet-total">
          <span>Total</span> <strong>{formatINR(res.finalPricePaise)}</strong>
        </p>

        <footer className="qt-sheet-foot">
          {c.name && (
            <strong>
              {c.name}
              {c.role ? ` · ${c.role}` : ''}
            </strong>
          )}
          <span>{[c.phone ? phoneLabel(c.phone) : null, c.email, c.website].filter(Boolean).join(' · ')}</span>
        </footer>
      </article>
    </div>
  )
}
