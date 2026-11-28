import { minuteOptions, to12h, to24h, type Period } from '@weddyzone/shared'
import { useState } from 'react'

interface Parts {
  hour: number | null
  minute: number | null
  period: Period | null
}

export interface TimePickerState {
  /** Nothing chosen. */
  empty: boolean
  /** Hour, minute and AM/PM all chosen. */
  complete: boolean
}

interface Props {
  /** The id of the hour <select>, so a field label can point at it. */
  id: string
  /** 24-hour "HH:MM" (India time), or '' for none: the same value the API stores. */
  value: string
  onChange: (value: string, state: TimePickerState) => void
  invalid?: boolean
  describedBy?: string
  disabled?: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')
const fromValue = (v: string): Parts => to12h(v) ?? { hour: null, minute: null, period: null }
const toValue = (p: Parts) => (p.hour !== null && p.minute !== null && p.period !== null ? to24h({ hour: p.hour, minute: p.minute, period: p.period }) : '')

/**
 * Hour (1–12) : Minute (5-minute steps) and an AM / PM toggle. Reads and writes the 24-hour "HH:MM"
 * value, so the API and the scheduler see exactly what the browser time box used to send.
 */
export function TimePicker12h({ id, value, onChange, invalid, describedBy, disabled }: Props) {
  const [parts, setParts] = useState<Parts>(() => fromValue(value))
  // The value changed from outside (another default, Clear, a different reminder): show it.
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== toValue(parts)) setParts(fromValue(value))
  }

  const set = (patch: Partial<Parts>) => {
    const next = { ...parts, ...patch }
    setParts(next)
    const v = toValue(next)
    setSeen(v)
    onChange(v, { complete: v !== '', empty: next.hour === null && next.minute === null && next.period === null })
  }

  const common = { 'aria-invalid': invalid || undefined, 'aria-describedby': describedBy, disabled }
  return (
    <div className="tp" role="group" aria-label="Time">
      <select id={id} className="tp-select" aria-label="Hour" value={parts.hour ?? ''} onChange={(e) => set({ hour: e.target.value === '' ? null : Number(e.target.value) })} {...common}>
        <option value="" disabled>
          --
        </option>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
          <option key={h} value={h}>
            {pad(h)}
          </option>
        ))}
      </select>
      <span className="tp-colon" aria-hidden="true">
        :
      </span>
      <select className="tp-select" aria-label="Minute" value={parts.minute ?? ''} onChange={(e) => set({ minute: e.target.value === '' ? null : Number(e.target.value) })} {...common}>
        <option value="" disabled>
          --
        </option>
        {minuteOptions(parts.minute).map((m) => (
          <option key={m} value={m}>
            {pad(m)}
          </option>
        ))}
      </select>
      <div className="tp-period">
        {(['AM', 'PM'] as const).map((p) => (
          <button key={p} type="button" className={`tp-period-btn${parts.period === p ? ' on' : ''}`} aria-pressed={parts.period === p} disabled={disabled} onClick={() => set({ period: p })}>
            {p}
          </button>
        ))}
      </div>
    </div>
  )
}
