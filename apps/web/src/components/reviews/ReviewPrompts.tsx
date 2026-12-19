import { REVIEW_TEXT_MAX, type AppReviewPromptDto, type CustomerReviewPromptDto, type CustomerReviewResultDto } from '@weddyzone/shared'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { api, isApiError } from '../../lib/api'
import { clientApi } from '../../lib/clientSession'
import { useReviewsEnabled } from './reviewsApi'
import { ReviewsBoundary, StarInput } from './Stars'

// The two review popups. Neither blocks anything: no backdrop, nothing behind is locked, X always
// closes, and they wait while any dialog (Submit Selection, an upload, a payment) is open. A failure
// anywhere here shows nothing rather than breaking the page.

const SHOW_AFTER_MS = 2500

const remembered = (key: string) => {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
const remember = (key: string) => {
  try {
    sessionStorage.setItem(key, '1')
  } catch {
    /* private mode: once per page load */
  }
}

/** Another dialog is open (Submit Selection, upload, payment…): don't show on top of it. */
const otherDialogOpen = () => Boolean(document.querySelector('[role="dialog"]:not(.rv-pop), [role="alertdialog"], iframe.razorpay-checkout-frame'))

/** Resolves when the page has been quiet for a moment with no other dialog open. */
function useQuietMoment(active: boolean) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!active) return
    let timer = window.setTimeout(function check() {
      if (otherDialogOpen()) timer = window.setTimeout(check, SHOW_AFTER_MS)
      else setReady(true)
    }, SHOW_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [active])
  return ready
}

function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId()
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !otherDialogOpen() && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <section className="rv-pop" role="dialog" aria-modal="false" aria-labelledby={`${id}-t`}>
      <header className="rv-pop-head">
        <h2 id={`${id}-t`}>{title}</h2>
        <button type="button" className="rv-pop-x" aria-label="Close" onClick={onClose}>
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>
      </header>
      {children}
    </section>
  )
}

function ReviewForm({
  textLabel,
  placeholder,
  extra,
  busy,
  error,
  onSubmit,
}: {
  textLabel: string
  placeholder: string
  extra?: ReactNode
  busy: boolean
  error: string | null
  onSubmit: (rating: number, text: string) => void
}) {
  const id = useId()
  const [rating, setRating] = useState(0)
  const [text, setText] = useState('')
  const [missing, setMissing] = useState(false)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!rating) return setMissing(true)
    onSubmit(rating, text)
  }
  return (
    <form className="rv-pop-form" onSubmit={submit} noValidate>
      <StarInput
        value={rating}
        disabled={busy}
        onChange={(n) => {
          setRating(n)
          setMissing(false)
        }}
      />
      {missing && (
        <p className="rv-error" role="alert">
          Please choose 1 to 5 stars
        </p>
      )}
      <label className="sr-only" htmlFor={`${id}-text`}>
        {textLabel}
      </label>
      <textarea id={`${id}-text`} rows={3} maxLength={REVIEW_TEXT_MAX} placeholder={placeholder} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      <span className="rv-count" aria-live="polite">
        {text.length}/{REVIEW_TEXT_MAX}
      </span>
      {extra}
      {error && (
        <p className="rv-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary rv-submit" disabled={busy}>
        {busy ? 'Sending…' : 'Submit'}
      </button>
    </form>
  )
}

// ---------------------------------------------------------------- A) customer → studio

function CustomerPrompt({ selectionId }: { selectionId: string }) {
  const seenKey = `wm-review-seen-${selectionId}`
  const [prompt, setPrompt] = useState<CustomerReviewPromptDto | null>(null)
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ rating: number; google: string | null } | null>(null)
  const [alreadySeen] = useState(() => remembered(seenKey))
  const quiet = useQuietMoment(Boolean(prompt?.show) && !alreadySeen)
  const open = quiet && Boolean(prompt?.show) && !closed

  useEffect(() => {
    if (remembered(seenKey)) return
    let alive = true
    clientApi(selectionId)
      .get<CustomerReviewPromptDto>(`/public/selection/${selectionId}/review`)
      .then((p) => alive && setPrompt(p))
      .catch(() => undefined) // off (404) or any problem: no popup
    return () => {
      alive = false
    }
  }, [selectionId, seenKey])

  useEffect(() => {
    if (open) remember(seenKey) // at most once per visit
  }, [open, seenKey])

  if (!open || !prompt) return null
  const close = () => {
    setClosed(true)
    if (!done) void clientApi(selectionId).post(`/public/selection/${selectionId}/review/dismiss`).catch(() => undefined)
  }

  if (done) {
    return (
      <Popup title={done.google ? 'Thank you!' : 'Thank you for your feedback.'} onClose={close}>
        {done.google ? (
          <div className="rv-thanks">
            <p>Would you also review us on Google?</p>
            <a className="btn btn-primary rv-submit" href={done.google} target="_blank" rel="noopener noreferrer" onClick={() => setClosed(true)}>
              <i className="bi bi-google" aria-hidden="true" /> Review on Google
            </a>
          </div>
        ) : (
          <p className="rv-thanks">We’ve shared it with {prompt.studioName}.</p>
        )}
      </Popup>
    )
  }

  return (
    <Popup title={`How was your experience with ${prompt.studioName}?`} onClose={close}>
      <ReviewForm
        textLabel="Your review"
        placeholder="Write your review..."
        busy={busy}
        error={error}
        onSubmit={(rating, text) => {
          setBusy(true)
          setError(null)
          clientApi(selectionId)
            .post<CustomerReviewResultDto>(`/public/selection/${selectionId}/review`, { rating, text })
            .then((r) => setDone({ rating, google: r.googleReviewUrl }))
            .catch((e) => (isApiError(e) && e.status === 409 ? setDone({ rating, google: null }) : setError(isApiError(e) ? e.message : 'Couldn’t send. Please try again.')))
            .finally(() => setBusy(false))
        }}
      />
    </Popup>
  )
}

/** On the customer's photo-selection page. Renders nothing unless Reviews is on and this project has no review. */
export function CustomerReviewPrompt({ selectionId }: { selectionId: string }) {
  return (
    <ReviewsBoundary>
      <CustomerPrompt selectionId={selectionId} />
    </ReviewsBoundary>
  )
}

// ---------------------------------------------------------------- B) studio → Wedmanage

const APP_SEEN = 'wm-app-review-seen'

function AppPrompt() {
  const [prompt, setPrompt] = useState<AppReviewPromptDto | null>(null)
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Ticked to begin with: a studio's review goes on the Wedmanage home page by itself, unless the studio unticks this.
  const [publicOk, setPublicOk] = useState(true)
  const [thanks, setThanks] = useState(false)
  const [alreadySeen] = useState(() => remembered(APP_SEEN))
  const quiet = useQuietMoment(Boolean(prompt?.show) && !alreadySeen)
  const open = quiet && Boolean(prompt?.show) && !closed

  useEffect(() => {
    if (remembered(APP_SEEN)) return
    let alive = true
    api
      .get<AppReviewPromptDto>('/reviews/app-prompt')
      .then((p) => alive && setPrompt(p))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (open) remember(APP_SEEN) // at most once per login session
  }, [open])

  if (!open || !prompt) return null
  const close = () => {
    setClosed(true)
    if (!thanks) void api.post('/reviews/app-prompt/dismiss').catch(() => undefined)
  }
  if (thanks) {
    return (
      <Popup title="Thank you!" onClose={() => setClosed(true)}>
        <p className="rv-thanks">Your feedback helps us make Wedmanage better.</p>
      </Popup>
    )
  }
  return (
    <Popup title="How are you enjoying Wedmanage?" onClose={close}>
      <ReviewForm
        textLabel="Your feedback"
        placeholder="Write your feedback..."
        busy={busy}
        error={error}
        extra={
          <label className="rv-check">
            <input type="checkbox" checked={publicOk} onChange={(e) => setPublicOk(e.target.checked)} disabled={busy} />
            <span>Allow Wedmanage to show my review on its website</span>
          </label>
        }
        onSubmit={(rating, text) => {
          setBusy(true)
          setError(null)
          api
            .post('/reviews/app', { rating, text, publicOk })
            .then(() => setThanks(true))
            .catch((e) => (isApiError(e) && e.status === 409 ? setThanks(true) : setError(isApiError(e) ? e.message : 'Couldn’t send. Please try again.')))
            .finally(() => setBusy(false))
        }}
      />
      {prompt.allowNever && (
        <button
          type="button"
          className="link rv-never"
          onClick={() => {
            setClosed(true)
            void api.post('/reviews/app-prompt/never').catch(() => undefined)
          }}
        >
          Don’t show again
        </button>
      )}
    </Popup>
  )
}

/** On the studio dashboard. Renders nothing (and asks nothing) unless Reviews is on and the popup is due. */
export function AppReviewPrompt() {
  const on = useReviewsEnabled()
  if (!on) return null
  return (
    <ReviewsBoundary>
      <AppPrompt />
    </ReviewsBoundary>
  )
}
