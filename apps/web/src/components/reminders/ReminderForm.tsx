import {
  dtFormSlot,
  formatIstTime12h,
  formatReminderDate,
  istDateTime,
  nextFullHourIST,
  formatReminderMoney,
  REMINDER_TEMPLATE_NAME_MAX,
  REPEAT_EVERY_MAX_DAYS,
  REPEAT_TIMES_MAX,
  isTemplateSendable,
  toIstParts,
  toPaise,
  todayIST,
  type ReminderAudience,
  type ReminderDto,
  type ReminderValues,
  type StaffDto,
  type StudioDefaultTemplateDto,
} from '@weddyzone/shared'
import { useMemo, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { FieldShell, SubmitButton } from '../form/form'
import { useStudioDefaults } from '../defaultTemplates/dtApi'
import { MessageEditor } from './MessageEditor'
import { TimePicker12h } from './TimePicker12h'
import { sendReminderOnWhatsApp, useBookingOptions, useRefreshReminders, useReminderTemplates, useRemindersStatus } from './remindersApi'

interface Props {
  type: ReminderAudience
  /** POST here to add (the booking's, staff member's or project's reminders). */
  createUrl: string
  values: ReminderValues
  /** Editing a Scheduled reminder (PATCH /reminders/:id). */
  editing?: ReminderDto | null
  /** Customer: the booking's due now (paise), the Due field's default. */
  bookingDuePaise?: number
  /** Staff: the other staff, for "Also send to". */
  otherStaff?: StaffDto[]
  /** Photo selection: the project has no customer number yet. */
  askPhone?: boolean
  /** Customer (default templates): the booking's event and booking dates, for a template's timing. */
  eventDate?: string
  bookingDate?: string
  /** Staff (assign team): the booking this reminder is about, chosen at the start. */
  defaultBookingId?: string
  /** Photo selection: the customer has submitted, so the templates offered are the editing updates. */
  afterSubmit?: boolean
  onDone: () => void
  onCancel?: () => void
}

const rupees = (paise: number) => String(paise / 100)

/**
 * The default schedule: the studio's default send time (Settings → Reminders) today, or tomorrow if
 * that has passed; without one, the next full hour (India): at 2:31 PM, 3:00 PM.
 */
function nextSlot(defaultTime?: string | null) {
  if (defaultTime) {
    const today = todayIST()
    const at = new Date(`${today}T${defaultTime}:00+05:30`)
    return at.getTime() > Date.now() + 5 * 60_000 ? { date: today, time: defaultTime } : { date: toIstParts(new Date(at.getTime() + 86_400_000)).date, time: defaultTime }
  }
  return nextFullHourIST()
}

/** "22 Nov 2026 at 3:30 PM" for a reminder's time. */
const whenLabel = (iso: string) => `${formatReminderDate(toIstParts(new Date(iso)).date)} at ${formatIstTime12h(iso)}`

/** Add / Edit reminder: template → editable message (with a live preview), the values it uses, and when. */
/** A template in the dropdown; Wedmanage defaults (default templates on) also carry a timing. */
interface Choice {
  id: string
  name: string
  body: string
  timing?: StudioDefaultTemplateDto
}

export function ReminderForm({ type, createUrl, values, editing, bookingDuePaise, otherStaff = [], askPhone, eventDate, bookingDate, defaultBookingId, afterSubmit, onDone, onCancel }: Props) {
  const templates = useReminderTemplates(type)
  const status = useRemindersStatus()
  const bookings = useBookingOptions()
  const refresh = useRefreshReminders()
  const dt = useStudioDefaults()
  const usable = useMemo<Choice[]>(() => {
    const own = (templates.data ?? []).filter((t) => isTemplateSendable(t.approvalStatus))
    if (!dt.live) return own.map((t) => ({ id: t.id, name: t.name, body: t.body }))
    // Default templates on: Wedmanage defaults first; an unedited seeded copy is shown as its default.
    const linked = new Set(dt.data?.linkedTemplateIds ?? [])
    return [
      ...(dt.data?.templates ?? [])
        .filter((t) => t.active && t.type === type && (type !== 'PHOTO_SELECTION' || (t.timingType === 'AFTER_SUBMITTED') === Boolean(afterSubmit)))
        .map((t) => ({ id: `default:${t.id}`, name: t.name, body: t.message, timing: t })),
      ...own.filter((t) => !linked.has(t.id)).map((t) => ({ id: t.id, name: t.name, body: t.body })),
    ]
  }, [templates.data, dt.live, dt.data, type, afterSubmit])
  const slot = editing ? toIstParts(new Date(editing.sendAt)) : nextSlot(status.data?.reminderDefaultTime)

  const [templateId, setTemplateId] = useState<string>(editing?.templateId ?? '')
  const [body, setBody] = useState(editing?.body ?? '')
  const [due, setDue] = useState(editing?.duePaise != null ? rupees(editing.duePaise) : bookingDuePaise != null ? rupees(bookingDuePaise) : '')
  const [bookingId, setBookingId] = useState(editing?.event?.bookingId ?? defaultBookingId ?? '')
  const [venue, setVenue] = useState(editing?.venue ?? '')
  const [reportTime, setReportTime] = useState(editing?.reportTime ?? '')
  const [also, setAlso] = useState<string[]>([])
  const [phone, setPhone] = useState('')
  const [repeat, setRepeat] = useState(false)
  const [everyDays, setEveryDays] = useState('2')
  const [times, setTimes] = useState('3')
  const [when, setWhen] = useState<'now' | 'later'>(editing ? 'later' : 'later')
  const [date, setDate] = useState(slot.date)
  /** 24-hour "HH:MM" (India), as the API takes it; '' while hour, minute or AM/PM is missing. */
  const [time, setTime] = useState(slot.time)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  /** Default templates: shown when a template's own time had passed and the next one was filled in. */
  const [slotNote, setSlotNote] = useState('')

  /** A Wedmanage default fills the date and time from its timing (the studio can still change them). */
  const applyTiming = (c: Choice | undefined, staffEventDate?: string | null) => {
    if (!c?.timing) return setSlotNote('')
    const evDate = type === 'STAFF' ? (staffEventDate ?? null) : type === 'CUSTOMER' ? (eventDate ?? null) : null
    const s = dtFormSlot(c.timing, { bookingDate: bookingDate ?? todayIST(), eventDate: evDate }, new Date())
    setWhen('later')
    setDate(s.date)
    setTime(s.time)
    setSlotNote(s.adjusted ? 'This template’s time has already passed, so the next possible time is filled in.' : '')
  }

  // The first time templates arrive, a new reminder starts from the default one.
  const [seeded, setSeeded] = useState(Boolean(editing))
  if (!seeded && usable.length > 0 && (!dt.live || dt.data)) {
    setSeeded(true)
    setTemplateId(usable[0].id)
    setBody(usable[0].body)
    applyTiming(usable[0])
  }

  const event = (bookings.data ?? []).find((b) => b.id === bookingId)
  const previewValues: Record<string, string | undefined> = {
    ...values,
    ...(type === 'CUSTOMER' && due.trim() !== '' && Number.isFinite(Number(due)) ? { due: formatReminderMoney(toPaise(Number(due))) } : {}),
    ...(type === 'STAFF' ? { event: event?.eventName ?? '', event_date: event ? formatReminderDate(event.eventDate) : '', venue, report_time: reportTime } : {}),
  }
  const autoSend = status.data?.autoSend ?? false

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErrors({})
    const sendNow = when === 'now'
    if (!sendNow) {
      if (!time) return setErrors({ time: 'Choose the hour, minute and AM or PM' })
      if (!date) return setErrors({ date: 'Choose a date, or Send now' })
      if (istDateTime(date, time).getTime() <= Date.now()) return setErrors({ time: 'Pick a time later than now' })
    }
    const payload: Record<string, unknown> = { body, sendNow, ...(sendNow ? {} : { date, time }) }
    // A Wedmanage default isn't one of the studio's templates: its message is sent as written here.
    if (!editing) payload.templateId = templateId && !templateId.startsWith('default:') ? templateId : undefined
    if (type === 'CUSTOMER') payload.due = due
    if (type === 'STAFF') Object.assign(payload, { bookingId, venue, reportTime }, editing ? {} : { alsoStaffIds: also })
    if (type === 'PHOTO_SELECTION') Object.assign(payload, { phone: askPhone ? phone : undefined, repeat: repeat ? { everyDays, times } : null })
    // "Send now" from the studio's WhatsApp: open the window inside the click so it isn't blocked.
    const win = sendNow && !autoSend ? window.open('', '_blank') : null
    setBusy(true)
    try {
      const res = editing ? await api.patch<ReminderDto>(`/reminders/${editing.id}`, payload) : await api.post<ReminderDto | ReminderDto[]>(createUrl, payload)
      const made = Array.isArray(res) ? res : [res]
      if (sendNow) {
        const ready = made.find((r) => r.status === 'READY')
        if (ready && win) {
          await sendReminderOnWhatsApp(ready, win)
          toast.success(made.length > 1 ? `Opening WhatsApp for ${ready.toName}. Tap Send on WhatsApp for the others.` : `Opening WhatsApp for ${ready.toName}…`)
        } else {
          win?.close()
          const first = made[0]
          if (first.status === 'SENT') toast.success('Reminder sent')
          else if (first.status === 'FAILED' || first.status === 'CANCELLED') toast.error(`Not sent: ${first.error ?? 'unknown reason'}`)
          else toast.success('Reminder ready to send')
        }
      } else {
        const at = whenLabel(made[0].sendAt)
        toast.success(editing ? `Reminder saved for ${at}` : made.length > 1 ? `${made.length} reminders scheduled, the first on ${at}` : `Reminder scheduled for ${at}`)
      }
      await refresh()
      onDone()
    } catch (err) {
      win?.close()
      if (isApiError(err) && err.fields) setErrors(err.fields)
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  const f = (k: string) => `rmf-${k}`
  return (
    <form className="rm-form" noValidate onSubmit={(e) => void submit(e)} data-testid="reminder-form">
      <div className="form-grid">
        {!editing && (
          <FieldShell label="Template" htmlFor={f('template')} error={errors.templateId}>
            <select
              id={f('template')}
              value={templateId}
              onChange={(e) => {
                const t = usable.find((x) => x.id === e.target.value)
                setTemplateId(e.target.value)
                if (t) setBody(t.body)
                applyTiming(t, event?.eventDate)
              }}
            >
              <option value="">No template (write your own)</option>
              {usable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name.slice(0, REMINDER_TEMPLATE_NAME_MAX)}
                </option>
              ))}
            </select>
          </FieldShell>
        )}

        {type === 'CUSTOMER' && (
          <FieldShell label="Due (₹)" htmlFor={f('due')} error={errors.due} hint="Filled in from the booking. Change it to mention a different amount.">
            <input id={f('due')} type="number" inputMode="decimal" min={0} step="0.01" value={due} onChange={(e) => setDue(e.target.value)} />
          </FieldShell>
        )}

        {type === 'STAFF' && (
          <>
            <FieldShell label="Event" htmlFor={f('event')} error={errors.bookingId} hint="Pick a booking: fills {event} and {event_date}.">
              <select
                id={f('event')}
                value={bookingId}
                onChange={(e) => {
                  setBookingId(e.target.value)
                  applyTiming(usable.find((x) => x.id === templateId), (bookings.data ?? []).find((b) => b.id === e.target.value)?.eventDate)
                }}
              >
                <option value="">No event</option>
                {(bookings.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.eventName} · {b.customerName} · {formatReminderDate(b.eventDate)}
                  </option>
                ))}
              </select>
            </FieldShell>
            <FieldShell label="Venue" htmlFor={f('venue')} error={errors.venue}>
              <input id={f('venue')} value={venue} maxLength={120} onChange={(e) => setVenue(e.target.value)} placeholder="e.g. Sri Mahal, Chennai" />
            </FieldShell>
            <FieldShell label="Report time" htmlFor={f('report')} error={errors.reportTime}>
              <input id={f('report')} value={reportTime} maxLength={40} onChange={(e) => setReportTime(e.target.value)} placeholder="e.g. 7:30 AM" />
            </FieldShell>
          </>
        )}

        {type === 'PHOTO_SELECTION' && askPhone && (
          <FieldShell label="Customer's WhatsApp number" htmlFor={f('phone')} required error={errors.phone} hint="Used for these reminders only.">
            <input id={f('phone')} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" />
          </FieldShell>
        )}
      </div>

      <MessageEditor id={f('body')} audience={type} value={body} onChange={setBody} values={previewValues} error={errors.body} />

      {type === 'STAFF' && !editing && otherStaff.length > 0 && (
        <fieldset className="rm-also">
          <legend>Also send to</legend>
          <div className="rm-also-list">
            {otherStaff.map((s) => (
              <label key={s.id} className="rm-check">
                <input type="checkbox" checked={also.includes(s.id)} onChange={(e) => setAlso((cur) => (e.target.checked ? [...cur, s.id] : cur.filter((x) => x !== s.id)))} />
                <span>{s.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset className="rm-when">
        <legend>When</legend>
        <div className="rm-choice" role="radiogroup" aria-label="When to send">
          <label className="rm-choice-opt">
            <input type="radio" name="rm-when" checked={when === 'later'} onChange={() => setWhen('later')} />
            <span>Schedule</span>
          </label>
          <label className="rm-choice-opt">
            <input type="radio" name="rm-when" checked={when === 'now'} onChange={() => setWhen('now')} />
            <span>Send now</span>
          </label>
        </div>
        {when === 'later' && (
          <div className="rm-when-row">
            <FieldShell label="Date" htmlFor={f('date')} required error={errors.date}>
              <input id={f('date')} type="date" min={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} />
            </FieldShell>
            <FieldShell label="Time (India)" htmlFor={f('time')} required error={errors.time === 'Choose a time in the future, or Send now' ? 'Pick a time later than now' : errors.time}>
              <TimePicker12h
                id={f('time')}
                value={time}
                invalid={Boolean(errors.time)}
                describedBy={errors.time ? `${f('time')}-error` : undefined}
                onChange={(v) => {
                  setTime(v)
                  setErrors(({ time: _drop, ...rest }) => rest)
                }}
              />
            </FieldShell>
          </div>
        )}
        {when === 'later' && slotNote && (
          <p className="muted rm-note" role="status">
            <i className="bi bi-info-circle" aria-hidden="true" /> {slotNote}
          </p>
        )}
        {type === 'PHOTO_SELECTION' && !editing && (
          <div className="rm-repeat">
            <label className="rm-check">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              <span>Auto-repeat until photos are selected</span>
            </label>
            {repeat && (
              <p className="rm-repeat-row">
                Remind every{' '}
                <input aria-label="Every how many days" type="number" min={1} max={REPEAT_EVERY_MAX_DAYS} value={everyDays} onChange={(e) => setEveryDays(e.target.value)} /> days, max{' '}
                <input aria-label="At most how many times" type="number" min={1} max={REPEAT_TIMES_MAX} value={times} onChange={(e) => setTimes(e.target.value)} /> times
                {(errors['repeat.everyDays'] || errors['repeat.times']) && <span className="field-error"> {errors['repeat.everyDays'] ?? errors['repeat.times']}</span>}
              </p>
            )}
          </div>
        )}
      </fieldset>

      <p className="muted rm-note">
        {autoSend
          ? 'Sent automatically on WhatsApp at the set time. 1 WhatsApp credit per message.'
          : 'At the set time it shows “Ready to send”: tap Send on WhatsApp to send it from your WhatsApp. 1 WhatsApp credit per message.'}
      </p>
      <div className="rm-form-actions">
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        )}
        <SubmitButton busy={busy} icon={when === 'now' ? 'whatsapp' : 'alarm'}>
          {when === 'now' ? 'Send now' : editing ? 'Save reminder' : 'Add reminder'}
        </SubmitButton>
      </div>
    </form>
  )
}
