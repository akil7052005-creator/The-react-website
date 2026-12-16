import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { reviewSettingsSchema } from '@weddyzone/shared'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { Card } from '../ui'
import { reviewKeys, useProjectRatings, usePublicAppReviews, useReviewsEnabled, useReviewSummary, useSiteReviews } from './reviewsApi'
import { ReviewsBoundary, Stars } from './Stars'

const date = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

/** Dashboard: "Your rating ⭐ 4.8 (24 reviews)", linking to Reviews. Hidden with Reviews off or no reviews. */
function RatingCardInner() {
  const on = useReviewsEnabled()
  const q = useReviewSummary(on)
  if (!on || !q.data || !q.data.total) return null
  return (
    <Link to="/reviews" className="rv-rating-card" aria-label={`Your rating ${q.data.average} out of 5 from ${q.data.total} reviews. Open Reviews`}>
      <i className="bi bi-star-fill" aria-hidden="true" />
      <span>
        Your rating <strong>{q.data.average?.toFixed(1)}</strong> ({q.data.total} review{q.data.total === 1 ? '' : 's'})
      </span>
      <i className="bi bi-chevron-right" aria-hidden="true" />
    </Link>
  )
}
export const RatingCard = () => (
  <ReviewsBoundary>
    <RatingCardInner />
  </ReviewsBoundary>
)

/** Photo Selection: the ratings of reviewed projects (empty with Reviews off). */
export function useReviewedProjects() {
  const on = useReviewsEnabled()
  return useProjectRatings(on).data ?? {}
}

export function ReviewedBadge({ rating }: { rating: number | undefined }) {
  if (!rating) return null
  return (
    <Link to="/reviews" className="rv-badge" title={`The customer rated you ${rating} out of 5`} aria-label={`Reviewed: ${rating} out of 5 stars`}>
      <i className="bi bi-star-fill" aria-hidden="true" /> {rating} Reviewed
    </Link>
  )
}

/** Settings → Studio details: the optional Google review link. */
function GoogleLinkInner() {
  const on = useReviewsEnabled()
  const q = useQuery({ queryKey: reviewKeys.settings, queryFn: () => api.get<{ googleReviewUrl: string }>('/reviews/settings'), enabled: on })
  if (!on || !q.data) return null
  return <GoogleLinkForm key={q.data.googleReviewUrl} initial={q.data.googleReviewUrl} />
}

function GoogleLinkForm({ initial }: { initial: string }) {
  const qc = useQueryClient()
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (googleReviewUrl: string) => api.put<{ googleReviewUrl: string }>('/reviews/settings', { googleReviewUrl }),
    onSuccess: (d) => {
      qc.setQueryData(reviewKeys.settings, d)
      toast.success(d.googleReviewUrl ? 'Google review link saved' : 'Google review link removed')
    },
    onError: (e) => setError(isApiError(e) ? (e.fields?.googleReviewUrl ?? e.message) : 'Could not save'),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = reviewSettingsSchema.safeParse({ googleReviewUrl: value })
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Enter a valid link')
    setError(null)
    save.mutate(parsed.data.googleReviewUrl)
  }
  return (
    <Card title="Google review link">
      <form className="rv-google-form" onSubmit={submit} noValidate>
        <div className={`field${error ? ' has-error' : ''}`}>
          <label htmlFor="rv-google">Link (optional)</label>
          <input
            id="rv-google"
            type="url"
            inputMode="url"
            placeholder="https://g.page/r/your-studio/review"
            value={value}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby="rv-google-hint"
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
          />
          <span id="rv-google-hint" className={error ? 'field-error' : 'field-hint'}>
            {error ?? 'Customers who give you 4 or 5 stars are invited to review you on Google too.'}
          </span>
        </div>
        <button type="submit" className="btn btn-primary" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      </form>
    </Card>
  )
}
export const GoogleReviewLinkCard = () => (
  <ReviewsBoundary>
    <GoogleLinkInner />
  </ReviewsBoundary>
)

/**
 * Wedmanage home page, under "How it works": studios' reviews of Wedmanage and couples' reviews of their studios, each
 * marked which it is. Approved reviews only; hidden when there are none (or Reviews is off), and the heading names only
 * who is there.
 */
function HomeReviewsInner() {
  const q = usePublicAppReviews()
  const d = q.data
  if (!d || !d.reviews.length) return null
  const studios = d.reviews.some((r) => r.audience !== 'couple')
  const couples = d.reviews.some((r) => r.audience === 'couple')
  return (
    <section className="pub-section rv-home" aria-labelledby="rv-home-title">
      <div className="pub-wrap">
        {/* The public page's section heading, written out: this file is also used inside the app, which doesn't load the public site. */}
        <h2 id="rv-home-title" className="pub-h2">
          What {studios && couples ? 'studios and couples' : studios ? 'studios' : 'couples'} say
        </h2>
        {d.average !== null && (
          <p className="rv-home-avg">
            <Stars value={d.average} size="lg" /> <strong>{d.average.toFixed(1)}</strong> from {d.total} studio review{d.total === 1 ? '' : 's'}
          </p>
        )}
        <div className="rv-home-grid">
          {d.reviews.map((r, i) => {
            const couple = r.audience === 'couple'
            return (
              <figure key={i} className="pub-card rv-home-card">
                <Stars value={r.rating} />
                {r.text && <blockquote>{r.text}</blockquote>}
                <figcaption>
                  {r.studioLogoUrl ? <img src={fileUrl(r.studioLogoUrl)} alt="" loading="lazy" /> : <i className={`bi bi-${couple ? 'hearts' : 'camera'}`} aria-hidden="true" />}
                  <span className="rv-home-who">
                    <span>{couple ? r.customerName : r.studioName}</span>
                    {couple && <small>about {r.studioName}</small>}
                  </span>
                  <span className={`rv-home-tag${couple ? ' couple' : ''}`}>{couple ? 'Couple' : 'Studio'}</span>
                </figcaption>
              </figure>
            )
          })}
        </div>
      </div>
    </section>
  )
}
export const HomeReviewsSection = () => (
  <ReviewsBoundary>
    <HomeReviewsInner />
  </ReviewsBoundary>
)

/** My Website "Reviews": only the reviews the studio chose. Null when there are none, so the section isn't shown. */
function SiteReviewsInner({ slug, preview }: { slug: string; preview: boolean }) {
  const q = useSiteReviews(slug, Boolean(slug))
  if (!q.data || !q.data.length) return null
  return (
    <section className="site-section rv-site" id="reviews">
      <h2>Reviews</h2>
      <div className="rv-site-grid">
        {q.data.map((r, i) => (
          <figure key={i} className="rv-site-card">
            <Stars value={r.rating} />
            {r.text && <blockquote>{r.text}</blockquote>}
            <figcaption>
              <strong>{r.customerName}</strong>
              <span>
                {r.eventName} · {date(r.createdAt)}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
      {preview && <p className="site-muted">Choose which reviews appear here on the Reviews page.</p>}
    </section>
  )
}
export function SiteReviews({ slug, preview = false, fallback = null }: { slug: string; preview?: boolean; fallback?: ReactNode }) {
  return (
    <ReviewsBoundary>
      <SiteReviewsOr slug={slug} preview={preview} fallback={fallback} />
    </ReviewsBoundary>
  )
}
/** The reviews, or — when there are none or Reviews is off — exactly what the section showed before. */
function SiteReviewsOr({ slug, preview, fallback }: { slug: string; preview: boolean; fallback: ReactNode }) {
  const q = useSiteReviews(slug, Boolean(slug))
  if (!q.data || !q.data.length) return <>{fallback}</>
  return <SiteReviewsInner slug={slug} preview={preview} />
}
