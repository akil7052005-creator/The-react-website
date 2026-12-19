import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AdminCoupleReviewDto, AppReviewDto } from '@weddyzone/shared'
import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Modal, useConfirm } from '../../components/Modal'
import { reviewKeys, useAdminAppReviews, useAdminCoupleReviews, useReviewsEnabled } from '../../components/reviews/reviewsApi'
import { Stars } from '../../components/reviews/Stars'
import { Card, EmptyState, ErrorState, PageHeader, StatCard, TableSkeleton, Toggle } from '../../components/ui'
import { api, isApiError } from '../../lib/api'

const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** Couples' reviews of studios that the studio shows on its own website: each can also go on the home page. */
function CoupleReviews() {
  const q = useAdminCoupleReviews()
  const qc = useQueryClient()
  const home = useMutation({
    mutationFn: (r: { id: string; on: boolean }) => api.patch<AdminCoupleReviewDto>(`/admin/app-reviews/couples/${r.id}/home`, { on: r.on }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: reviewKeys.adminCouples })
      toast.success(r.showOnHome ? 'Shown on the home page' : 'Removed from the home page')
    },
    onError: (e) => toast.error(isApiError(e) ? e.message : 'Could not change it'),
  })
  const rows = q.data ?? []

  return (
    <Card title="Couple reviews" subtitle="What couples said about their studio. Listed once the studio shows it on its own website. Ask before you put someone’s name on the home page." flush>
      {q.isPending ? (
        <TableSkeleton rows={3} cols={7} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="hearts" title="No couple reviews to show yet" text="A review appears here after the studio turns on “Show on My Website” for it." />
      ) : (
        <div className="pl-scroll">
          <table className="pl-table rv-table" data-testid="couple-reviews-table">
            <thead>
              <tr>
                <th className="pl-c-sno">S.No</th>
                <th>Couple</th>
                <th>Studio</th>
                <th>Rating</th>
                <th>Review</th>
                <th>Date</th>
                <th>Show on Home</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="pl-c-sno">{i + 1}</td>
                  <td>
                    <strong className="pl-name">{r.customerName}</strong>
                  </td>
                  <td>{r.studioName}</td>
                  <td>
                    <Stars value={r.rating} size="sm" />
                  </td>
                  <td className="rv-text-cell">{r.text ? <span title={r.text}>{r.text}</span> : <span className="muted">—</span>}</td>
                  <td>{date(r.createdAt)}</td>
                  <td>
                    <Toggle checked={r.showOnHome} disabled={home.isPending} onChange={() => home.mutate({ id: r.id, on: !r.showOnHome })} label={<span className="sr-only">Show {r.customerName}’s review on the home page</span>} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

/** /admin/app-reviews: what studios say about Wedmanage (Show on Home only for reviews the studio allowed), and couples' reviews of studios. */
export default function AdminAppReviews() {
  const on = useReviewsEnabled()
  const q = useAdminAppReviews()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [viewing, setViewing] = useState<AppReviewDto | null>(null)
  const home = useMutation({
    mutationFn: (r: { id: string; on: boolean }) => api.patch<AppReviewDto>(`/admin/app-reviews/${r.id}/home`, { on: r.on }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: reviewKeys.admin })
      toast.success(r.showOnHome ? 'Shown on the home page' : 'Removed from the home page')
    },
    onError: (e) => toast.error(isApiError(e) ? e.message : 'Could not change it'),
  })
  if (!on) return <Navigate to="/admin" replace />
  const rows = q.data?.data ?? []

  async function hide(r: AppReviewDto) {
    await confirm({
      title: 'Hide this review?',
      message: `${r.studioName}’s review will be removed from this list and from the home page.`,
      confirmLabel: 'Hide review',
      tone: 'danger',
      icon: 'eye-slash',
      onConfirm: async () => {
        await api.patch(`/admin/app-reviews/${r.id}/hide`)
        await qc.invalidateQueries({ queryKey: reviewKeys.admin })
        toast.success('Review hidden')
      },
    })
  }

  return (
    <div className="stack rv-page">
      <PageHeader title="App Reviews" subtitle="What studios and website visitors say about Wedmanage. Studio reviews (when the studio allowed it) and visitor reviews go on the home page by themselves. To take one down, turn off Show on Home, or Hide it." />
      <div className="grid grid-2">
        <StatCard icon="star-fill" label="Average rating" value={q.data?.summary.average != null ? q.data.summary.average.toFixed(1) : '—'} tone="wine" />
        <StatCard icon="chat-square-heart" label="Total reviews" value={q.data?.summary.total ?? '—'} tone="royal" />
      </div>
      <Card title="Reviews" flush>
        {q.isPending ? (
          <TableSkeleton rows={5} cols={8} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon="star" title="No reviews yet" text="Studios are invited to rate Wedmanage from their dashboard." />
        ) : (
          <div className="pl-scroll">
            <table className="pl-table rv-table" data-testid="app-reviews-table">
              <thead>
                <tr>
                  <th className="pl-c-sno">S.No</th>
                  <th>Studio</th>
                  <th>Rating</th>
                  <th>Review</th>
                  <th>Date</th>
                  <th>Public OK</th>
                  <th>Show on Home</th>
                  <th className="pl-c-action">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id}>
                    <td className="pl-c-sno">{i + 1}</td>
                    <td>
                      <strong className="pl-name">{r.studioName}</strong>
                      {r.source === 'VISITOR' && <span className="rv-home-tag visitor rv-admin-tag">Visitor</span>}
                    </td>
                    <td>
                      <Stars value={r.rating} size="sm" />
                    </td>
                    <td className="rv-text-cell">{r.text ? <span title={r.text}>{r.text}</span> : <span className="muted">—</span>}</td>
                    <td>{date(r.createdAt)}</td>
                    <td>{r.publicOk ? <span className="rv-yes">Yes</span> : <span className="muted">No</span>}</td>
                    <td title={r.publicOk ? undefined : 'The studio didn’t allow it to be shown'}>
                      <Toggle checked={r.showOnHome} disabled={!r.publicOk || home.isPending} onChange={() => home.mutate({ id: r.id, on: !r.showOnHome })} label={<span className="sr-only">Show {r.studioName}’s review on the home page</span>} />
                    </td>
                    <td className="pl-c-action">
                      <div className="pl-actions">
                        <button type="button" className="pl-act manage" onClick={() => setViewing(r)} aria-label={`View ${r.studioName}’s review`}>
                          <i className="bi bi-eye" /> View
                        </button>
                        <button type="button" className="pl-act delete" onClick={() => void hide(r)} aria-label={`Hide ${r.studioName}’s review`}>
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
      </Card>
      <CoupleReviews />
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title={viewing.studioName} subtitle={date(viewing.createdAt)} icon="star" size="sm">
          <div className="rv-view">
            <Stars value={viewing.rating} size="lg" />
            {viewing.text ? <p className="rv-view-text">{viewing.text}</p> : <p className="muted">No written review.</p>}
            <p className="muted">
              {viewing.source === 'VISITOR'
                ? 'Sent from the Wedmanage home page by a visitor. It shows there by itself; turn off Show on Home to take it down.'
                : viewing.publicOk
                  ? 'The studio allowed this review on the Wedmanage website.'
                  : 'The studio did not allow this review on the website.'}
            </p>
          </div>
        </Modal>
      )}
    </div>
  )
}
