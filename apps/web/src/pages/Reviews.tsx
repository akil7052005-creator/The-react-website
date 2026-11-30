import { useMutation, useQueryClient } from '@tanstack/react-query'
import { REVIEW_PAGE_SIZES, type CustomerReviewDto } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Modal, useConfirm } from '../components/Modal'
import { reviewKeys, useReviewList, useReviewsEnabled } from '../components/reviews/reviewsApi'
import { Stars } from '../components/reviews/Stars'
import { Card, EmptyState, ErrorState, PageHeader, Pagination, StatCard, TableSkeleton, Toggle } from '../components/ui'
import { useUrlState } from '../hooks/useUrlState'
import { api, isApiError } from '../lib/api'

const SIZES = REVIEW_PAGE_SIZES.map(String)
const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
const RATINGS: [string, string][] = [
  ['', 'All ratings'],
  ['5', '5 stars'],
  ['4', '4 stars'],
  ['low', '3 stars and below'],
]

function ReviewView({ review, onClose }: { review: CustomerReviewDto; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={review.customerName} subtitle={`${review.eventName} · ${date(review.createdAt)}`} icon="star" size="sm">
      <div className="rv-view">
        <Stars value={review.rating} size="lg" />
        {review.text ? <p className="rv-view-text">{review.text}</p> : <p className="muted">No written review.</p>}
      </div>
    </Modal>
  )
}

/** /reviews: what customers said about the studio. The studio can show reviews on My Website or hide them, never edit them. */
function Reviews() {
  const on = useReviewsEnabled()
  const [url, setUrl] = useUrlState({ rating: '', from: '', to: '', page: '1', limit: '10', review: '' })
  const page = Math.max(1, Number(url.page) || 1)
  const limit = SIZES.includes(url.limit) ? Number(url.limit) : 10
  const q = { page, limit, rating: url.rating || undefined, from: url.from || undefined, to: url.to || undefined }
  const list = useReviewList(q)
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [viewing, setViewing] = useState<CustomerReviewDto | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: reviewKeys.all })

  const website = useMutation({
    mutationFn: (r: { id: string; on: boolean }) => api.patch<CustomerReviewDto>(`/reviews/${r.id}/website`, { on: r.on }),
    onSuccess: (r) => {
      void refresh()
      toast.success(r.showOnWebsite ? 'Shown on My Website' : 'Removed from My Website')
    },
    onError: (e) => toast.error(isApiError(e) ? e.message : 'Could not change it'),
  })

  if (!on) return <Navigate to="/" replace />
  const rows = list.data?.data ?? []
  const s = list.data?.summary
  // A notification links here with ?review=<project>: open that review.
  const fromBell = url.review ? rows.find((r) => r.projectId === url.review) : undefined
  const filtered = Boolean(url.rating || url.from || url.to)

  async function hide(r: CustomerReviewDto) {
    await confirm({
      title: 'Hide this review?',
      message: `${r.customerName}’s review will be removed from your Reviews and from My Website. This can’t be undone.`,
      confirmLabel: 'Hide review',
      tone: 'danger',
      icon: 'eye-slash',
      onConfirm: async () => {
        await api.patch(`/reviews/${r.id}/hide`)
        await refresh()
        toast.success('Review hidden')
      },
    })
  }

  return (
    <div className="stack rv-page">
      <PageHeader eyebrow="Business Suite" title="Reviews" subtitle="What your customers say after choosing their photos. Turn on “Show on My Website” for the ones you want on your website." />

      <div className="grid rv-summary" data-testid="review-summary">
        <StatCard icon="star-fill" label="Average rating" value={s?.average != null ? s.average.toFixed(1) : '—'} tone="wine" />
        <StatCard icon="chat-square-heart" label="Total reviews" value={s?.total ?? '—'} tone="royal" />
        <StatCard icon="5-circle" label="5 stars" value={s?.five ?? '—'} tone="green" />
        <StatCard icon="4-circle" label="4 stars" value={s?.four ?? '—'} tone="gold" />
        <StatCard icon="3-circle" label="3 stars and below" value={s?.threeOrLess ?? '—'} tone="red" />
      </div>

      <Card title="Customer reviews" flush>
        <div className="list-toolbar rv-toolbar">
          <label className="rv-filter">
            <span className="sr-only">Rating</span>
            <select aria-label="Rating" value={url.rating} onChange={(e) => setUrl({ rating: e.target.value, page: '1' })}>
              {RATINGS.map(([v, l]) => (
                <option key={l} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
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
          <TableSkeleton rows={5} cols={8} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              icon="search"
              title="No reviews match"
              text="Try another rating or dates."
              action={
                <button className="btn btn-ghost" onClick={() => setUrl({ rating: '', from: '', to: '', page: '1' })}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <EmptyState icon="star" title="No reviews yet" text="Customers are invited to rate you on their photo-selection page. Their reviews appear here." />
          )
        ) : (
          <div className="pl-scroll">
            <table className="pl-table rv-table" data-testid="reviews-table">
              <thead>
                <tr>
                  <th className="pl-c-sno">S.No</th>
                  <th>Customer</th>
                  <th>Event</th>
                  <th>Rating</th>
                  <th>Review</th>
                  <th>Date</th>
                  <th>Show on My Website</th>
                  <th className="pl-c-action">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="pl-c-sno">{(page - 1) * limit + i + 1}</td>
                    <td>
                      <strong className="pl-name">{r.customerName}</strong>
                    </td>
                    <td>{r.eventName}</td>
                    <td>
                      <Stars value={r.rating} size="sm" />
                    </td>
                    <td className="rv-text-cell">{r.text ? <span title={r.text}>{r.text}</span> : <span className="muted">—</span>}</td>
                    <td>{date(r.createdAt)}</td>
                    <td>
                      <Toggle checked={r.showOnWebsite} disabled={website.isPending} onChange={() => website.mutate({ id: r.id, on: !r.showOnWebsite })} label={<span className="sr-only">Show {r.customerName}’s review on My Website</span>} />
                    </td>
                    <td className="pl-c-action">
                      <div className="pl-actions">
                        <button type="button" className="pl-act manage" onClick={() => setViewing(r)} aria-label={`View ${r.customerName}’s review`}>
                          <i className="bi bi-eye" /> View
                        </button>
                        <button type="button" className="pl-act delete" onClick={() => void hide(r)} aria-label={`Hide ${r.customerName}’s review`}>
                          <i className="bi bi-eye-slash" /> Hide
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={page} limit={limit} total={list.data.meta.total} onPage={(p) => setUrl({ page: String(p) })} />}
      </Card>

      {(viewing ?? fromBell) && (
        <ReviewView
          review={(viewing ?? fromBell)!}
          onClose={() => {
            setViewing(null)
            if (url.review) setUrl({ review: '' })
          }}
        />
      )}
    </div>
  )
}

export default Reviews
