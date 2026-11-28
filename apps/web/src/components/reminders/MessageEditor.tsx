import { missingValuesMessage, PLACEHOLDER_LABELS, REMINDER_MESSAGE_MAX, REMINDER_PLACEHOLDERS, renderReminder, type ReminderAudience } from '@weddyzone/shared'
import { useRef } from 'react'

interface Props {
  id: string
  audience: ReminderAudience
  value: string
  onChange: (v: string) => void
  /** Values for the live preview (sample values on the Templates tab, the real ones on a reminder). */
  values: Record<string, string | undefined>
  error?: string
  label?: string
  /** On the Templates tab, sample values are always complete: no "missing" note. */
  showMissing?: boolean
}

/**
 * The message box: buttons insert a {placeholder} where the cursor is, and the preview below shows the
 * message as it will be sent. The server fills the placeholders again when it is sent.
 */
export function MessageEditor({ id, audience, value, onChange, values, error, label = 'Message', showMissing = true }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (key: string) => {
    const el = ref.current
    const token = `{${key}}`
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`
    onChange(next)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }
  const preview = renderReminder(value, audience, values)
  return (
    <div className={`field full rm-message${error ? ' has-error' : ''}`}>
      <div className="field-label-row">
        <label htmlFor={id}>
          {label}
          <span className="req" aria-hidden="true">
            {' '}
            *
          </span>
        </label>
        <span className={`char-count${value.length > REMINDER_MESSAGE_MAX ? ' over' : ''}`} aria-live="polite">
          {value.length}/{REMINDER_MESSAGE_MAX}
        </span>
      </div>
      <div className="rm-chips" role="group" aria-label="Insert a value">
        {REMINDER_PLACEHOLDERS[audience].map((k) => (
          <button key={k} type="button" className="rm-chip" onClick={() => insert(k)} aria-label={`Insert ${PLACEHOLDER_LABELS[k] ?? k}`} title={PLACEHOLDER_LABELS[k]}>
            {`{${k}}`}
          </button>
        ))}
      </div>
      <textarea
        id={id}
        ref={ref}
        rows={4}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={`${id}-preview${error ? ` ${id}-error` : ''}`}
        aria-required
      />
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          <i className="bi bi-exclamation-circle" /> {error}
        </p>
      )}
      <div className="rm-preview" id={`${id}-preview`} aria-live="polite">
        <span className="rm-preview-label">
          <i className="bi bi-whatsapp" aria-hidden="true" /> Preview
        </span>
        <p data-testid="message-preview">{preview.text || <span className="muted">Your message appears here.</span>}</p>
        {showMissing && preview.missing.length > 0 && <p className="rm-missing">{missingValuesMessage(preview.missing)}</p>}
      </div>
    </div>
  )
}
