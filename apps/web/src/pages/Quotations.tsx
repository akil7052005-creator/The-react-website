import { useMutation } from '@tanstack/react-query'
import { formatINR, quotationDiscountLabel, type QuotationDto } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useMe } from '../auth/AuthProvider'
import { useCqLive, useEnquiryFormsHidden } from '../components/customerQuotations/cqApi'
import { CqTab } from '../components/customerQuotations/CqTab'
import { useConfirm } from '../components/Modal'
import { QuotationFormModal } from '../components/quotations/QuotationForm'
import { useQuotations, useQuotationsLive, useRefreshQuotations } from '../components/quotations/quotationsApi'
import { ResponsesTab } from '../components/quotations/ResponsesTab'
import { ShareQuotationModal } from '../components/quotations/ShareQuotation'
import { Card, EmptyState, ErrorState, PageHeader, TableSkeleton, Toggle } from '../components/ui'
import { useUrlState } from '../hooks/useUrlState'
import { api } from '../lib/api'
import { toastError } from '../lib/query'
import { BOOKING_QUOTATION, NAV_LABELS } from '../nav'

/** /quotations: the studio's quotations (with share links) and what customers sent back. */
export default function Quotations() {
  const live = useQuotationsLive()
  const me = useMe()
  const [url, setUrl] = useUrlState({ tab: '' })
  const responsesTab = url.tab === 'responses'
  // Customer quotations on (CUSTOMER_QUOTATIONS_ENABLED): a third tab; off, the page is as before.
  const cqLive = useCqLive()
  // ENQUIRY_FORMS_UI_HIDDEN (on by default with customer quotations): only Customer quotations, no tab bar
  // ("My quotations", "Responses" and Create quotation are hidden). Enquiry forms, their links and data keep working.
  const hideForms = useEnquiryFormsHidden()
  const customerTab = cqLive && (url.tab === 'customer' || (hideForms && !responsesTab))
  const list = useQuotations()
  const refresh = useRefreshQuotations()
  const confirm = useConfirm()
  const [form, setForm] = useState<QuotationDto | 'new' | null>(null)
  const [sharing, setSharing] = useState<QuotationDto | null>(null)

  const active = useMutation({
    mutationFn: (q: QuotationDto) => api.patch<QuotationDto>(`/quotations/${q.id}/active`, { active: !q.active }),
    onSuccess: async (q) => {
      await refresh()
      toast.success(q.active ? `“${q.title}” is on` : `“${q.title}” is off. Its link shows “no longer available”.`)
    },
    onError: (e) => toastError(e),
  })
  const duplicate = useMutation({
    mutationFn: (q: QuotationDto) => api.post<QuotationDto>(`/quotations/${q.id}/duplicate`),
    onSuccess: async (q) => {
      await refresh()
      toast.success(`Copied as “${q.title}”`)
    },
    onError: (e) => toastError(e),
  })

  if (!live) return <Navigate to="/" replace />
  // Hidden tabs (ENQUIRY_FORMS_UI_HIDDEN): their addresses open the page itself.
  if (hideForms && (url.tab === 'responses' || url.tab === 'my')) return <Navigate to={BOOKING_QUOTATION.quotation} replace />
  const rows = list.data ?? []

  const remove = (q: QuotationDto) =>
    confirm({
      title: `Delete “${q.title}”?`,
      message: 'Its link stops working. Responses already received stay in the Responses tab.',
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        try {
          await api.delete(`/quotations/${q.id}`)
          await refresh()
          toast.success('Quotation deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })

  return (
    <div className="stack qt-page">
      <PageHeader
        eyebrow={NAV_LABELS.bookingQuotation}
        title="Quotations"
        subtitle={hideForms ? 'Create a quotation for your customer and send it as an image on WhatsApp.' : 'Make a quotation, share its link, and customers send their details and the services they need.'}
        actions={
          !responsesTab &&
          !customerTab &&
          !hideForms && (
            <button className="btn btn-primary" onClick={() => setForm('new')}>
              <i className="bi bi-plus-lg" aria-hidden="true" /> Create quotation
            </button>
          )
        }
      />

      {/* ENQUIRY_FORMS_UI_HIDDEN: only Customer quotations is left, so no tab bar (My quotations and Responses come back with it off). */}
      {!hideForms && (
        <div className="tabs qt-tabs" role="tablist" aria-label="Quotations">
          <button role="tab" aria-selected={!responsesTab && !customerTab} className={!responsesTab && !customerTab ? 'on' : ''} onClick={() => setUrl({ tab: '' })}>
            My quotations
          </button>
          <button role="tab" aria-selected={responsesTab} className={responsesTab ? 'on' : ''} onClick={() => setUrl({ tab: 'responses' })}>
            Responses
          </button>
          {cqLive && (
            <button role="tab" aria-selected={customerTab} className={customerTab ? 'on' : ''} onClick={() => setUrl({ tab: 'customer' })}>
              Customer quotations
            </button>
          )}
        </div>
      )}

      {responsesTab ? (
        <ResponsesTab quotations={rows} />
      ) : customerTab ? (
        <CqTab />
      ) : (
        <Card title="My quotations" flush>
          {list.isPending ? (
            <TableSkeleton rows={4} cols={7} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon="file-earmark-text"
              title="No quotations yet"
              text="Create a quotation with your services and price, then share its link with customers."
              action={
                <button className="btn btn-primary" onClick={() => setForm('new')}>
                  <i className="bi bi-plus-lg" /> Create quotation
                </button>
              }
            />
          ) : (
            <div className="pl-scroll">
              <table className="pl-table qt-table" data-testid="quotations-table">
                <thead>
                  <tr>
                    <th className="pl-c-sno">S.No</th>
                    <th>Title</th>
                    <th className="qt-num">Price</th>
                    <th>Offer</th>
                    <th className="qt-num">Responses</th>
                    <th>Active</th>
                    <th className="pl-c-action">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((q, i) => {
                    const off = quotationDiscountLabel(q.discountType, q.discountValue)
                    return (
                      <tr key={q.id}>
                        <td className="pl-c-sno">{i + 1}</td>
                        <td>
                          <strong className="pl-name">{q.title}</strong>
                          <span className="qt-sub">{q.services.length} services</span>
                        </td>
                        <td className="qt-num">
                          {off ? (
                            <>
                              <s className="muted">{formatINR(q.pricePaise)}</s> <strong>{formatINR(q.finalPricePaise)}</strong>
                            </>
                          ) : (
                            formatINR(q.pricePaise)
                          )}
                        </td>
                        <td>{off || q.offerText ? <span className="qt-offer">{[off, q.offerText].filter(Boolean).join(' · ')}</span> : <span className="muted">—</span>}</td>
                        <td className="qt-num">
                          {q.responseCount > 0 ? (
                            <button type="button" className="link" onClick={() => setUrl({ tab: 'responses', quotation: q.id } as Record<string, string>)}>
                              {q.responseCount}
                            </button>
                          ) : (
                            0
                          )}
                        </td>
                        <td>
                          <Toggle checked={q.active} disabled={active.isPending} onChange={() => active.mutate(q)} label={<span className="sr-only">{q.title} active</span>} />
                        </td>
                        <td className="pl-c-action">
                          <div className="pl-actions">
                            <button type="button" className="pl-act manage" onClick={() => setSharing(q)} aria-label={`Share ${q.title}`}>
                              <i className="bi bi-share" /> Share
                            </button>
                            <button type="button" className="pl-act" onClick={() => setForm(q)} aria-label={`Edit ${q.title}`}>
                              <i className="bi bi-pencil" /> Edit
                            </button>
                            <button type="button" className="pl-act" onClick={() => duplicate.mutate(q)} disabled={duplicate.isPending} aria-label={`Duplicate ${q.title}`}>
                              <i className="bi bi-copy" /> Duplicate
                            </button>
                            <button type="button" className="pl-act delete" onClick={() => void remove(q)} aria-label={`Delete ${q.title}`}>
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
        </Card>
      )}

      {form && <QuotationFormModal quotation={form === 'new' ? null : form} onClose={() => setForm(null)} />}
      {sharing && <ShareQuotationModal quotation={sharing} studioName={me.studio.name} onClose={() => setSharing(null)} />}
    </div>
  )
}
