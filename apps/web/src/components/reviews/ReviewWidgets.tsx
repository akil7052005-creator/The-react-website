import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { reviewSettingsSchema, type PublicHomeReviewDto } from '@weddyzone/shared'
import { useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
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

/** Marquee speed, and how long it stays still after a finger lifts. */
const MARQUEE_PX_PER_SEC = 45
const RESUME_AFTER_TOUCH_MS = 2500

const TAG: Record<PublicHomeReviewDto['audience'], string> = { studio: 'Studio', couple: 'Couple', visitor: 'Visitor' }
const ICON: Record<PublicHomeReviewDto['audience'], string> = { studio: 'camera', couple: 'hearts', visitor: 'person-heart' }

function ReviewCard({ r }: { r: PublicHomeReviewDto }) {
  const couple = r.audience === 'couple'
  const studio = r.audience === 'studio'
  return (
    <figure className="pub-card rv-home-card">
      <Stars value={r.rating} />
      {r.text && <blockquote>{r.text}</blockquote>}
      <figcaption>
        {r.studioLogoUrl ? <img src={fileUrl(r.studioLogoUrl)} alt="" loading="lazy" /> : <i className={`bi bi-${ICON[r.audience]}`} aria-hidden="true" />}
        <span className="rv-home-who">
          <span>{studio ? r.studioName : r.customerName}</span>
          {couple && <small>about {r.studioName}</small>}
        </span>
        <span className={`rv-home-tag${r.audience === 'studio' ? '' : ` ${r.audience}`}`}>{TAG[r.audience]}</span>
      </figcaption>
    </figure>
  )
}

/**
 * The review cards. When they don't fit the width they glide from right to left in a loop (the set is drawn twice, the
 * second copy hidden from screen readers); it holds still while the pointer is over it, a finger is on it or something
 * inside has focus, and starts again a moment after a finger lifts. When they all fit, they just sit there. With
 * "reduce motion" on, nothing moves and the row can be scrolled by hand instead.
 */
function ReviewsRow({ reviews }: { reviews: PublicHomeReviewDto[] }) {
  const viewport = useRef<HTMLDivElement>(null)
  const firstSet = useRef<HTMLDivElement>(null)
  const resume = useRef<number | undefined>(undefined)
  const [run, setRun] = useState<{ on: boolean; shift: number; secs: number }>({ on: false, shift: 0, secs: 0 })
  const [held, setHeld] = useState(false)

  // Do the cards, side by side in one row, fit the width? (Cards have one fixed width, so this is a sum.)
  useLayoutEffect(() => {
    const v = viewport.current
    const set = firstSet.current
    if (!v || !set) return
    const measure = () => {
      const card = set.firstElementChild as HTMLElement | null
      if (!card) return
      const gap = parseFloat(getComputedStyle(set).columnGap) || 0
      const row = reviews.length * card.offsetWidth + (reviews.length - 1) * gap
      const on = row > v.clientWidth + 1
      const next = { on, shift: Math.round(row + gap), secs: Math.max(20, Math.round(row / MARQUEE_PX_PER_SEC)) }
      setRun((old) => (old.on === next.on && old.shift === next.shift && old.secs === next.secs ? old : next))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(v)
    return () => ro.disconnect()
  }, [reviews])

  useLayoutEffect(() => () => window.clearTimeout(resume.current), [])

  const touchStart = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return
    window.clearTimeout(resume.current)
    setHeld(true)
  }
  const touchEnd = (e: ReactPointerEvent) => {
    if (e.pointerType === 'mouse') return
    window.clearTimeout(resume.current)
    resume.current = window.setTimeout(() => setHeld(false), RESUME_AFTER_TOUCH_MS)
  }

  return (
    <div
      ref={viewport}
      className={`rv-viewport${run.on ? ' scrolling' : ''}${held ? ' held' : ''}`}
      role="group"
      aria-label="Reviews"
      data-marquee={run.on ? 'on' : 'off'}
      onPointerDown={touchStart}
      onPointerUp={touchEnd}
      onPointerCancel={touchEnd}
      style={run.on ? ({ '--rv-shift': `${run.shift}px`, '--rv-secs': `${run.secs}s` } as CSSProperties) : undefined}
    >
      <div className="rv-track">
        <div className="rv-set" ref={firstSet}>
          {reviews.map((r, i) => (
            <ReviewCard key={i} r={r} />
          ))}
        </div>
        {run.on && (
          <div className="rv-set rv-clone" aria-hidden="true">
            {reviews.map((r, i) => (
              <ReviewCard key={i} r={r} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Wedmanage home page, under "How it works": studios' reviews of Wedmanage and couples' reviews of their studios, each
 * marked which it is. Only the reviews that are switched on; hidden when there are none (or Reviews is off), and the heading names only
 * who is there.
 */
function HomeReviewsInner({ onWrite }: { onWrite?: () => void }) {
  const q = usePublicAppReviews()
  const d = q.data
  if (!d) return null
  if (!d.reviews.length) {
    // No review yet: visitors who can write one see an invitation instead of an empty gap. Otherwise nothing at all.
    if (!d.on || !onWrite) return null
    return (
      <section className="pub-section rv-home" aria-labelledby="rv-home-title">
        <div className="pub-wrap">
          <h2 id="rv-home-title" className="pub-h2">
            What people say
          </h2>
          <div className="pub-card rv-home-empty">
            <span className="rv-stars lg" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((n) => (
                <i key={n} className="bi bi-star" />
              ))}
            </span>
            <h3>Be the first to review</h3>
            <p>No reviews yet. Tell others what you think of Wedmanage.</p>
            <button type="button" className="pub-btn" onClick={onWrite}>
              Write a review
            </button>
          </div>
        </div>
      </section>
    )
  }
  const sides = (['studio', 'couple', 'visitor'] as const).filter((a) => d.reviews.some((r) => r.audience === a)).map((a) => `${a}s`)
  const who = sides.length > 1 ? `${sides.slice(0, -1).join(', ')} and ${sides[sides.length - 1]}` : sides[0]
  const visitors = d.reviews.some((r) => r.audience === 'visitor')
  return (
    <section className="pub-section rv-home" aria-labelledby="rv-home-title">
      <div className="pub-wrap">
        {/* The public page's section heading, written out: this file is also used inside the app, which doesn't load the public site. */}
        <h2 id="rv-home-title" className="pub-h2">
          What {who} say
        </h2>
        {d.average !== null && (
          <p className="rv-home-avg">
            <Stars value={d.average} size="lg" /> <strong>{d.average.toFixed(1)}</strong> from {d.total} {visitors ? 'review' : 'studio review'}
            {d.total === 1 ? '' : 's'}
          </p>
        )}
        <ReviewsRow reviews={d.reviews} />
        {onWrite && d.on && (
          <p className="rv-home-write">
            <button type="button" className="pub-btn ghost" onClick={onWrite}>
              Write a review
            </button>
          </p>
        )}
      </div>
    </section>
  )
}
/** `onWrite`: given only to visitors who may write a review (reviews on, nobody signed in); it adds the Write a review buttons. */
export const HomeReviewsSection = ({ onWrite }: { onWrite?: () => void }) => (
  <ReviewsBoundary>
    <HomeReviewsInner onWrite={onWrite} />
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
