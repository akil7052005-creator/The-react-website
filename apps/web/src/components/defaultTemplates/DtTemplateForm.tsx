import {
  DT_DAYS_MAX,
  DT_PLACEHOLDERS,
  DT_TEAM_TIMING,
  DT_TYPE_LABELS,
  dtAutoOk,
  dtHasDays,
  dtHasTime,
  dtPreview,
  dtTimingOk,
  PLACEHOLDER_LABELS,
  REMINDER_MESSAGE_MAX,
  REMINDER_TEMPLATE_NAME_MAX,
  type DtSending,
  type DtTiming,
  type DtType,
} from '@weddyzone/shared'
import { useRef, useState, type FormEvent } from 'react'
import { isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { FieldShell, SubmitButton } from '../form/form'
import { Modal } from '../Modal'
import { TimePicker12h } from '../reminders/TimePicker12h'

export interface DtFormValues {
  name: string
  type: DtType
  message: string
  timingType: DtTiming
  days: number
  defaultTime: string
  sendingMode: DtSending
  active: boolean
}

/** The message box with clickable {placeholder} chips for the type and a live preview (sample values). */
export function DtMessageEditor({ id, type, value, onChange, error }: { id: string; type: DtType; value: string; onChange: (v: string) => void; error?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const insert = (key: string) => {
    const el = ref.current
    const token = `{${key}}`
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    onChange(`${value.slice(0, start)}${token}${value.slice(end)}`)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }
  return (
    <div className={`field full rm-message${error ? ' has-error' : ''}`}>
      <div className="field-label-row">
        <label htmlFor={id}>
          Message<span className="req" aria-hidden="true"> *</span>
        </label>
        <span className={`char-count${value.length > REMINDER_MESSAGE_MAX ? ' over' : ''}`} aria-live="polite">
          {value.length}/{REMINDER_MESSAGE_MAX}
        </span>
      </div>
      <div className="rm-chips" role="group" aria-label="Insert a value">
        {DT_PLACEHOLDERS[type].map((k) => (
          <button key={k} type="button" className="rm-chip" onClick={() => insert(k)} aria-label={`Insert ${PLACEHOLDER_LABELS[k] ?? k}`}>
            {`{${k}}`}
          </button>
        ))}
      </div>
      <textarea id={id} ref={ref} rows={4} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error) || undefined} aria-describedby={`${id}-preview`} aria-required />
      {error && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {error}
        </p>
      )}
      <div className="rm-preview" id={`${id}-preview`} aria-live="polite">
        <span className="rm-preview-label">
          <i className="bi bi-whatsapp" aria-hidden="true" /> Preview
        </span>
        {/* Plain text: React escapes it. */}
        <p data-testid="dt-preview">{value ? dtPreview(value, type) : <span className="muted">Your message appears here.</span>}</p>
      </div>
    </div>
  )
}

interface Props {
  /** "admin": every field. "studio": the studio's own copy (message, timing, time). */
  mode: 'admin' | 'studio'
  title: string
  initial: DtFormValues
  /** Admin, editing: a saved template keeps its type. */
  lockType?: boolean
  /** Types offered (admin). */
  types?: DtType[]
  onSave: (v: DtFormValues) => Promise<unknown>
  onClose: () => void
}

/** Add / Edit template. Times are India time, in 5-minute steps (the 12-hour picker). */
export function DtTemplateForm({ mode, title, initial, lockType, types = ['CUSTOMER', 'STAFF', 'PHOTO_SELECTION'], onSave, onClose }: Props) {
  const [v, setV] = useState<DtFormValues>(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof DtFormValues>(k: K, val: DtFormValues[K]) => setV((cur) => ({ ...cur, [k]: val }))
  const canAuto = dtAutoOk(v.type, v.timingType)
  const photoType = v.type === 'PHOTO_SELECTION'
  const teamType = v.type === 'TEAM'
  /** A type change keeps the timing only if the new type can have it. */
  const retype = (type: DtType) => setV((cur) => ({ ...cur, type, timingType: type === 'TEAM' ? DT_TEAM_TIMING : dtTimingOk(type, cur.timingType) ? cur.timingType : 'BEFORE_EVENT' }))
  const bookingOptions = [
    <option key="BOOKING_DAY" value="BOOKING_DAY">
      On booking day
    </option>,
    <option key="EVENT_DAY" value="EVENT_DAY">
      On event day
    </option>,
    <option key="BEFORE_EVENT" value="BEFORE_EVENT">
      Days before event
    </option>,
    <option key="AFTER_EVENT" value="AFTER_EVENT">
      Days after event
    </option>,
  ]
  /** After sent / submitted: 0 days means right when it happens. */
  const zeroIsNow = v.timingType === 'AFTER_SENT' || v.timingType === 'AFTER_SUBMITTED' || v.timingType === 'AFTER_DELIVERED'
  const f = (k: string) => `dtf-${k}`

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (mode === 'admin' && !v.name.trim()) errs.name = 'Enter the template name'
    if (!v.message.trim()) errs.message = 'Enter the message'
    if (v.message.length > REMINDER_MESSAGE_MAX) errs.message = `At most ${REMINDER_MESSAGE_MAX} characters`
    if (dtHasDays(v.timingType) && !(Number.isInteger(v.days) && v.days >= 0 && v.days <= DT_DAYS_MAX)) errs.days = `Enter 0 to ${DT_DAYS_MAX} days`
    if (!v.defaultTime) errs.defaultTime = 'Choose the hour, minute and AM or PM'
    else if (Number(v.defaultTime.slice(3)) % 5 !== 0) errs.defaultTime = 'Choose minutes in 5-minute steps'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      await onSave({ ...v, days: dtHasDays(v.timingType) ? v.days : 0, sendingMode: canAuto ? v.sendingMode : 'MANUAL' })
      onClose()
    } catch (err) {
      if (isApiError(err) && err.fields) setErrors(err.fields)
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      icon="bell"
      size="lg"
      busy={busy}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <SubmitButton busy={busy} form="dt-form" icon="check2">
            Save template
          </SubmitButton>
        </>
      }
    >
      <form id="dt-form" noValidate onSubmit={(e) => void submit(e)} data-testid="dt-form" className="stack-sm">
        {mode === 'admin' && (
          <div className="form-grid">
            <FieldShell label="Template name" htmlFor={f('name')} required error={errors.name}>
              <input id={f('name')} value={v.name} maxLength={REMINDER_TEMPLATE_NAME_MAX} onChange={(e) => set('name', e.target.value)} autoComplete="off" />
            </FieldShell>
            <FieldShell label="Type" htmlFor={f('type')} required error={errors.type} hint={lockType ? 'A saved template keeps its type.' : undefined}>
              <select id={f('type')} value={v.type} disabled={lockType} onChange={(e) => retype(e.target.value as DtType)}>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {DT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </FieldShell>
          </div>
        )}

        <DtMessageEditor id={f('message')} type={v.type} value={v.message} onChange={(m) => set('message', m)} error={errors.message} />

        <div className="form-grid">
          <FieldShell label="Timing" htmlFor={f('timing')} required error={errors.timingType}>
            <select id={f('timing')} value={v.timingType} onChange={(e) => set('timingType', e.target.value as DtTiming)}>
              {teamType && <option value={DT_TEAM_TIMING}>When the team is assigned</option>}
              {photoType && (
                <optgroup label="Photo selection">
                  <option value="AFTER_SENT">Before selection (photos sent, not yet submitted)</option>
                  <option value="BEFORE_DEADLINE">Before the gallery closes</option>
                  <option value="AFTER_SUBMITTED">After submission</option>
                  <option value="AFTER_DELIVERED">After delivery</option>
                </optgroup>
              )}
              {teamType ? null : photoType ? <optgroup label="Booking">{bookingOptions}</optgroup> : bookingOptions}
            </select>
          </FieldShell>
          {dtHasDays(v.timingType) && (
            <FieldShell label="Days" htmlFor={f('days')} required error={errors.days} hint={zeroIsNow ? '0 = right away' : undefined}>
              <input id={f('days')} type="number" inputMode="numeric" min={0} max={DT_DAYS_MAX} value={Number.isNaN(v.days) ? '' : v.days} onChange={(e) => set('days', e.target.value === '' ? Number.NaN : Number(e.target.value))} />
            </FieldShell>
          )}
          {dtHasTime(v.timingType) && (
            <FieldShell label="Default time (India)" htmlFor={f('time')} required error={errors.defaultTime}>
              <TimePicker12h id={f('time')} value={v.defaultTime} invalid={Boolean(errors.defaultTime)} onChange={(t) => set('defaultTime', t)} />
            </FieldShell>
          )}
        </div>

        {mode === 'admin' && (
          <>
            <fieldset className="dt-modes">
              <legend>Sending</legend>
              {canAuto ? (
                <div className="dt-mode-cards" role="radiogroup" aria-label="Sending">
                  <label className={`dt-mode-card${v.sendingMode === 'AUTO' ? ' on' : ''}`}>
                    <input type="radio" name="dt-mode" checked={v.sendingMode === 'AUTO'} onChange={() => set('sendingMode', 'AUTO')} />
                    <strong>Auto</strong>
                    <span>{teamType ? 'Sent to each person on WhatsApp when the team is assigned' : photoType ? 'Made for every project and sent at the set time' : 'Scheduled for every booking and sent at the set time'}</span>
                  </label>
                  <label className={`dt-mode-card${v.sendingMode === 'MANUAL' ? ' on' : ''}`}>
                    <input type="radio" name="dt-mode" checked={v.sendingMode === 'MANUAL'} onChange={() => set('sendingMode', 'MANUAL')} />
                    <strong>Manual</strong>
                    <span>{teamType ? 'Ready to send when the team is assigned; the studio taps Send' : photoType || v.type === 'STAFF' ? 'Studio picks it and sends it themselves' : 'Added to every booking at the set time; the studio taps Send'}</span>
                  </label>
                </div>
              ) : (
                <p className="muted">
                  <span className="pill pill-neutral" title="Auto coming later">
                    Manual
                  </span>{' '}
                  {photoType ? 'Auto needs a Photo selection timing (before selection, before the gallery closes, after submission or after delivery).' : 'Auto sending is for Customer, Photo selection and Team templates.'}
                </p>
              )}
            </fieldset>
            <label className="rm-check">
              <input type="checkbox" checked={v.active} onChange={(e) => set('active', e.target.checked)} />
              <span>Active (shown to every studio)</span>
            </label>
          </>
        )}
        {mode === 'studio' && <p className="muted rm-note">Saving makes your own copy. Wedmanage’s original stays as it is; “Reset to default” brings it back.</p>}
      </form>
    </Modal>
  )
}
