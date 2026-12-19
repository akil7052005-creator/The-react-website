import { useMutation, useQueryClient } from '@tanstack/react-query'
import { VISITOR_REVIEW_TEXT_MAX, visitorReviewSchema } from '@weddyzone/shared'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, isApiError } from '../../lib/api'
import { PUBLIC_APP_REVIEWS_KEY } from './reviewsApi'
import { ReviewsBoundary, StarInput } from './Stars'

/** How long a visitor stays on the Home page before the card slides in (only time with the tab in view counts). */
export const VISITOR_PROMPT_AFTER_MS = 180_000
/** In this browser's storage, once the card has been shown: it is never shown again here, however the visitor answers. */
export const VISITOR_PROMPT_KEY = 'wm-visitor-review-asked'

/** True when this browser was already asked. Storage that can't be read counts as asked: better never ask than ask twice. */
export function visitorAlreadyAsked() {
  try {
    return window.localStorage.getItem(VISITOR_PROMPT_KEY) !== null
  } catch {
    return true
  }
}
/** Remembers the ask. False when the browser won't keep it (then the card is not shown at all). */
function rememberAsked() {
  try {
    window.localStorage.setItem(VISITOR_PROMPT_KEY, new Date().toISOString())
    return true
  } catch {
    return false
  }
}

/**
 * "Enjoying the site? Leave us a review": a small card in the corner (a bar at the bottom on phones), not a pop-up that
 * blocks the page. Shown once per browser, after more than 3 minutes on the public Home page. Closing it with ✕ or
 * "No thanks" counts as the answer: it does not come back. A review goes to the same place as studios' reviews,
 * tagged Visitor, and shows on the Home page at once (the admin can switch it off or hide it).
 */
export function VisitorReviewPrompt({ enabled, openRequest = 0 }: { enabled: boolean; openRequest?: number }) {
  // Shown by the 3-minute timer.
  const [timed, setTimed] = useState(false)
  // The Write a review button in the reviews section counts its presses in `openRequest`; the card is open for the latest
  // press until the visitor closes it (`closedRequest` is the press they closed).
  const [closedRequest, setClosedRequest] = useState(0)
  const asked = enabled && openRequest > 0 && openRequest !== closedRequest
  // A press is the visitor's own choice, so it counts as the answer: the 3-minute card does not come on top of it or after it.
  useEffect(() => {
    if (asked) rememberAsked()
  }, [asked])
  useEffect(() => {
    if (!enabled || visitorAlreadyAsked()) return
    let seen = 0
    const tick = window.setInterval(() => {
      if (document.visibilityState === 'visible') seen += 1000
      if (seen <= VISITOR_PROMPT_AFTER_MS) return
      window.clearInterval(tick)
      // Another tab may have asked in the meantime.
      if (!visitorAlreadyAsked() && rememberAsked()) setTimed(true)
    }, 1000)
    return () => window.clearInterval(tick)
  }, [enabled])
  if (!timed && !asked) return null
  return (
    <ReviewsBoundary>
      <PromptCard
        onClose={() => {
          setTimed(false)
          setClosedRequest(openRequest)
        }}
        focusKey={asked ? openRequest : 0}
      />
    </ReviewsBoundary>
  )
}

function PromptCard({ onClose, focusKey }: { onClose: () => void; focusKey: number }) {
  const [rating, setRating] = useState(0)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [trap, setTrap] = useState('')
  const [errors, setErrors] = useState<{ rating?: string; name?: string; text?: string; form?: string }>({})
  const [done, setDone] = useState(false)
  const card = useRef<HTMLElement>(null)

  const client = useQueryClient()
  const send = useMutation({
    mutationFn: (body: { name: string; rating: number; text?: string; website?: string }) => api.post<{ ok: true }>('/public/app-reviews', body),
    onSuccess: () => {
      setDone(true)
      // The review is already on the page: reload the list so it shows in the box behind the card, not only on the next visit.
      void client.invalidateQueries({ queryKey: PUBLIC_APP_REVIEWS_KEY })
    },
    onError: (e) =>
      setErrors({ form: isApiError(e) && e.status === 429 ? 'You have sent a few already. Please try again later.' : isApiError(e) ? e.message : 'Could not send your review. Please try again.' }),
  })

  // Opened (or asked for again) by the visitor's own button press: put the keyboard on the first star. The 3-minute card never takes focus.
  useEffect(() => {
    if (focusKey > 0) card.current?.querySelector<HTMLElement>('.rv-star-btn')?.focus()
  }, [focusKey])

  // After "Thank you", the card closes by itself.
  useEffect(() => {
    if (!done) return
    const t = window.setTimeout(onClose, 7000)
    return () => window.clearTimeout(t)
  }, [done, onClose])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = visitorReviewSchema.safeParse({ name, rating: rating || undefined, text: text || undefined, website: trap || undefined })
    if (!parsed.success) {
      const next: typeof errors = {}
      for (const i of parsed.error.issues) {
        const k = i.path[0]
        if ((k === 'rating' || k === 'name' || k === 'text') && !next[k]) next[k] = i.message
      }
      return setErrors(next)
    }
    setErrors({})
    send.mutate(parsed.data)
  }

  return (
    <aside ref={card} className="rv-visit" aria-labelledby="rv-visit-title" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <button type="button" className="rv-visit-x" onClick={onClose} aria-label="Close">
        <i className="bi bi-x-lg" aria-hidden="true" />
      </button>
      {done ? (
        <div className="rv-visit-done" role="status">
          <i className="bi bi-heart-fill" aria-hidden="true" />
          <h2 id="rv-visit-title">Thank you!</h2>
          <p>Your review is now on this page.</p>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          <h2 id="rv-visit-title">Enjoying the site?</h2>
          <p className="rv-visit-sub">Leave us a quick review of Wedmanage.</p>
          <div className={`rv-visit-field${errors.rating ? ' has-error' : ''}`}>
            <StarInput value={rating} onChange={(n) => (setRating(n), setErrors((o) => ({ ...o, rating: undefined })))} disabled={send.isPending} />
            {errors.rating && <span className="field-error">{errors.rating}</span>}
          </div>
          <div className={`rv-visit-field${errors.name ? ' has-error' : ''}`}>
            <label htmlFor="rv-visit-name">Your name</label>
            <input id="rv-visit-name" type="text" autoComplete="name" maxLength={60} value={name} aria-invalid={Boolean(errors.name) || undefined} disabled={send.isPending} onChange={(e) => (setName(e.target.value), setErrors((o) => ({ ...o, name: undefined })))} />
            {errors.name && <span className="field-error">{errors.name}</span>}
          </div>
          <div className={`rv-visit-field${errors.text ? ' has-error' : ''}`}>
            <label htmlFor="rv-visit-text">Your review (optional)</label>
            <textarea id="rv-visit-text" rows={3} maxLength={VISITOR_REVIEW_TEXT_MAX} value={text} aria-invalid={Boolean(errors.text) || undefined} disabled={send.isPending} onChange={(e) => (setText(e.target.value), setErrors((o) => ({ ...o, text: undefined })))} />
            {errors.text && <span className="field-error">{errors.text}</span>}
          </div>
          {/* A trap for bots: people never see or fill it. */}
          <div className="rv-visit-trap" aria-hidden="true">
            <label htmlFor="rv-visit-site">Website</label>
            <input id="rv-visit-site" type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
          </div>
          <p className="rv-visit-note">Your name and review will be shown on our website.</p>
          {errors.form && (
            <p className="field-error" role="alert">
              {errors.form}
            </p>
          )}
          <div className="rv-visit-actions">
            <button type="submit" className="pub-btn" disabled={send.isPending}>
              {send.isPending ? 'Sending…' : 'Send review'}
            </button>
            <button type="button" className="pub-link" onClick={onClose} disabled={send.isPending}>
              No thanks
            </button>
          </div>
        </form>
      )}
    </aside>
  )
}
