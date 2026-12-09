import { useQueryClient } from '@tanstack/react-query'
import { todayIST, type BookingDto, type TeamMessageDto } from '@weddyzone/shared'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate } from '../../utils/format'
import { DtMessageEditor } from '../defaultTemplates/DtTemplateForm'
import { useStudioDefaults } from '../defaultTemplates/dtApi'
import { FieldShell, SubmitButton } from '../form/form'
import { Modal } from '../Modal'
import { TimePicker12h } from '../reminders/TimePicker12h'
import { CardSkeleton, ErrorState } from '../ui'
import { BookingTeamSection } from './TeamMessages'
import { teamKeys, useBookingTeam } from './teamApi'

/**
 * Reminders → Team: a booking's team reminders (the messages to its Captain and members) with Add reminder:
 * a one-off reminder to one of them, outside the Team templates. `startAdding`: open with the form (the tab's
 * Add reminder button).
 */
export function TeamRemindersModal({ booking, assigned, startAdding = false, onClose }: { booking: BookingDto; assigned: boolean; startAdding?: boolean; onClose: () => void }) {
  const [adding, setAdding] = useState(startAdding)
  return (
    <Modal open onClose={onClose} title={`Team reminders · ${booking.customerName}`} subtitle={`${booking.eventName}, ${formatDate(booking.eventDate)}`} icon="people" size="xl" className="rm-modal">
      {assigned ? (
        <>
          <BookingTeamSection booking={booking} assigned />
          {adding ? (
            <section className="rm-form-card" aria-label="Add reminder">
              <h3>Add reminder</h3>
              <TeamReminderForm booking={booking} onDone={() => setAdding(false)} />
            </section>
          ) : (
            <button className="btn btn-primary rm-add-reminder" onClick={() => setAdding(true)}>
              <i className="bi bi-plus-lg" /> Add reminder
            </button>
          )}
        </>
      ) : (
        <p className="muted rm-empty-line">No team assigned yet. Assign one in Booking &amp; Quotation → Booking; its team reminders then show here.</p>
      )}
    </Modal>
  )
}

/** To: the Captain or a member; the message (Team values filled in for that person); Send now or a date and time. */
function TeamReminderForm({ booking, onDone }: { booking: BookingDto; onDone: () => void }) {
  const team = useBookingTeam(booking.id, true)
  const defaults = useStudioDefaults()
  const qc = useQueryClient()
  const [phone, setPhone] = useState('')
  const [body, setBody] = useState<string | null>(null)
  const [later, setLater] = useState(false)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  if (team.isPending) return <CardSkeleton rows={3} />
  if (team.isError || !team.data) return <ErrorState error={team.error} onRetry={() => team.refetch()} />
  const t = team.data
  const people = [
    { phone: t.captain.phone, name: t.captain.name, role: 'Captain' },
    ...t.members.filter((m) => m.phone !== t.captain.phone).map((m) => ({ phone: m.phone, name: m.name, role: m.category ?? 'Team member' })),
  ]
  const to = phone || people[0].phone
  // Starts from the studio's Team template ("Team assigned"), if it has one on.
  const message = body ?? defaults.data?.templates.find((x) => x.type === 'TEAM' && x.active)?.message ?? ''

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!message.trim()) errs.body = 'Enter the message'
    if (later && !date) errs.date = 'Choose a date, or Send now'
    if (later && !time) errs.time = 'Choose a time, or Send now'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      const r = await api.post<TeamMessageDto>(`/bookings/${booking.id}/team/reminders`, { phone: to, body: message, sendNow: !later, date: later ? date : undefined, time: later ? time : undefined })
      await qc.invalidateQueries({ queryKey: teamKeys.booking(booking.id) })
      toast.success(r.status === 'SCHEDULED' ? `Reminder to ${r.toName} scheduled` : `Reminder to ${r.toName} is ready: tap Send`)
      onDone()
    } catch (err) {
      if (isApiError(err) && err.fields) setErrors(err.fields)
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={(e) => void submit(e)} data-testid="team-reminder-form" className="stack-sm">
      <FieldShell label="Send to" htmlFor="tmr-to" required error={errors.phone}>
        <select id="tmr-to" value={to} onChange={(e) => setPhone(e.target.value)}>
          {people.map((p) => (
            <option key={p.phone} value={p.phone}>
              {p.role} · {p.name}
            </option>
          ))}
        </select>
      </FieldShell>
      <DtMessageEditor id="tmr-body" type="TEAM" value={message} onChange={setBody} error={errors.body} />
      <div className="rm-choice" role="radiogroup" aria-label="When">
        <label className="rm-choice-opt">
          <input type="radio" name="tmr-when" checked={!later} onChange={() => setLater(false)} />
          <span>Send now</span>
        </label>
        <label className="rm-choice-opt">
          <input type="radio" name="tmr-when" checked={later} onChange={() => setLater(true)} />
          <span>Schedule</span>
        </label>
      </div>
      {later && (
        <div className="form-grid">
          <FieldShell label="Date" htmlFor="tmr-date" required error={errors.date}>
            <input id="tmr-date" type="date" min={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} />
          </FieldShell>
          <FieldShell label="Time (India)" htmlFor="tmr-time" required error={errors.time}>
            <TimePicker12h id="tmr-time" value={time} invalid={Boolean(errors.time)} onChange={setTime} />
          </FieldShell>
        </div>
      )}
      <div className="rm-form-actions">
        <button type="button" className="btn btn-ghost" onClick={onDone} disabled={busy}>
          Cancel
        </button>
        <SubmitButton busy={busy} icon="check2">
          {later ? 'Schedule reminder' : 'Add reminder'}
        </SubmitButton>
      </div>
    </form>
  )
}
