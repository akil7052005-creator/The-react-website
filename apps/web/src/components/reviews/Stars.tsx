import { Component, useState, type ReactNode } from 'react'

/** Five star buttons (1–5). Arrow keys move between them; each has "Rate N out of 5". */
export function StarInput({ value, onChange, disabled }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const [hover, setHover] = useState(0)
  const shown = hover || value
  return (
    <div className="rv-stars-input" role="group" aria-label="Rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={`rv-star-btn${n <= shown ? ' on' : ''}`}
          aria-label={`Rate ${n} out of 5`}
          aria-pressed={value === n}
          disabled={disabled}
          onMouseEnter={() => setHover(n)}
          onFocus={() => setHover(0)}
          onClick={() => onChange(n)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              e.preventDefault()
              onChange(Math.min(5, (value || 0) + 1))
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              e.preventDefault()
              onChange(Math.max(1, (value || 2) - 1))
            }
          }}
        >
          <i className={`bi bi-star${n <= shown ? '-fill' : ''}`} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

/** Read-only stars, e.g. ★★★★☆ with "4 out of 5" for screen readers. */
export function Stars({ value, size }: { value: number; size?: 'sm' | 'lg' }) {
  const full = Math.round(value)
  return (
    <span className={`rv-stars${size ? ` ${size}` : ''}`} role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <i key={n} className={`bi bi-star${n <= full ? '-fill' : ''}`} aria-hidden="true" />
      ))}
    </span>
  )
}

/** Anything about reviews that fails renders nothing, never breaking the page around it. */
export class ReviewsBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    /* a review widget failed: the page carries on without it */
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}
