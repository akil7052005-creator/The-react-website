import { useMutation, useQuery } from '@tanstack/react-query'
import type { PhotoSelectionReminderContextDto, SelectionDto } from '@weddyzone/shared'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState, Toggle } from '../ui'
import { ReminderForm } from './ReminderForm'
import { RemindersTable } from './RemindersTable'
import { useRefreshReminders, useRemindersStatus } from './remindersApi'

const SENT_STATUSES = ['SENT', 'IN_PROGRESS', 'SUBMITTED', 'DELIVERED']
/** The photos were sent / shared with the customer. */
export const selectionWasSent = (s: Pick<SelectionDto, 'status' | 'sharedAt'>) => Boolean(s.sharedAt) || SENT_STATUSES.includes(s.status)
/** The customer submitted their selection. */
export const selectionDone = (s: Pick<SelectionDto, 'status'>) => s.status === 'SUBMITTED' || s.status === 'DELIVERED'

/**
 * Photo Selection ACTION column: Reminder, after Upload & Download. Not usable until the photos are sent
 * (aria-disabled, so the "Send the photos first" tooltip still shows); "Selection done" once submitted.
 */
export function SelectionReminderButton({ s, onOpen }: { s: SelectionDto; onOpen: (s: SelectionDto) => void }) {
  const sent = selectionWasSent(s)
  const done = selectionDone(s)
  if (done) {
    return (
      <button type="button" className="pl-act rm-sel-act done" onClick={() => onOpen(s)} aria-label={`Selection done: reminder history for ${s.event.title}`} title="Selection done: send an editing update">
        <i className="bi bi-bell-slash" aria-hidden="true" />
        <span className="sr-only">Selection done</span>
      </button>
    )
  }
  return (
    <button
      type="button"
      className={`pl-act rm-sel-act${sent ? '' : ' off'}`}
      aria-disabled={!sent || undefined}
      title={sent ? 'Reminder' : 'Send the photos first'}
      onClick={() => (sent ? onOpen(s) : toast.info('Send the photos first'))}
      aria-label={sent ? `Reminder for ${s.event.title}` : `Reminder for ${s.event.title}: send the photos first`}
    >
      <i className="bi bi-bell" aria-hidden="true" />
      <span className="sr-only">Reminder</span>
    </button>
  )
}

/** The Reminder popup: template → message → now / schedule (with auto-repeat), and the history below. */
export function SelectionReminderModal({ selection, onClose }: { selection: SelectionDto; onClose: () => void }) {
  const ctx = useQuery({
    queryKey: ['reminders', 'selection', selection.id],
    queryFn: () => api.get<PhotoSelectionReminderContextDto>(`/photo-selection/${selection.id}/reminders`),
  })
  const [formKey, setFormKey] = useState(0)
  const d = ctx.data
  return (
    <Modal open onClose={onClose} title={`Reminder · ${selection.client.name}`} subtitle={selection.event.title} icon="bell" size="xl" className="rm-modal">
      {ctx.isPending ? (
        <CardSkeleton rows={4} />
      ) : ctx.isError || !d ? (
        <ErrorState error={ctx.error} onRetry={() => ctx.refetch()} />
      ) : (
        <>
          {d.selection.done && (
            <p className="rm-banner info" role="status">
              <i className="bi bi-check2-circle" aria-hidden="true" /> Selection done: {d.selection.customerName} has selected their photos, so the “select your photos” reminders were stopped. Send an update about the editing below.
            </p>
          )}
          {!d.selection.sent ? (
            <p className="rm-banner warn" role="status">
              <i className="bi bi-send" aria-hidden="true" /> Send the photos first.
            </p>
          ) : (
            <section className="rm-form-card" aria-label="Send a reminder">
              <ReminderForm
                key={formKey}
                type="PHOTO_SELECTION"
                createUrl={`/photo-selection/${selection.id}/reminders`}
                values={d.values}
                askPhone={!d.selection.phone}
                afterSubmit={d.selection.done}
                onDone={() => setFormKey((k) => k + 1)}
              />
            </section>
          )}
          <h3 className="rm-history-title">Reminder history</h3>
          {d.reminders.length === 0 ? <p className="muted rm-empty-line">No reminders sent yet.</p> : <RemindersTable type="PHOTO_SELECTION" rows={d.reminders} />}
        </>
      )}
    </Modal>
  )
}

/**
 * Studio default (new, off unless turned on): auto-send a selection reminder if the photos aren't
 * selected within X days of sending.
 */
export function SelectionAutoReminderCard() {
  const status = useRemindersStatus()
  const refresh = useRefreshReminders()
  const current = status.data?.selectionAutoReminderDays ?? null
  const [days, setDays] = useState<string | null>(null)
  const shown = days ?? String(current ?? 3)
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (value: number | null) => api.patch('/reminders/settings', { selectionAutoReminderDays: value }),
    onSuccess: async (_, value) => {
      await refresh()
      setDays(null)
      setError(null)
      toast.success(value === null ? 'Automatic selection reminder turned off' : `Automatic reminder after ${value} day${value === 1 ? '' : 's'}`)
    },
    onError: (e) => {
      setError(isApiError(e) ? (e.fields?.selectionAutoReminderDays ?? e.message) : 'Could not save')
      toastError(e)
    },
  })
  if (!status.data) return null
  const on = current !== null
  const submit = (e: FormEvent) => {
    e.preventDefault()
    save.mutate(Number(shown))
  }
  return (
    <section className="pl-card rm-auto-card" aria-labelledby="rm-auto-title">
      <h2 id="rm-auto-title" className="pl-title">
        Selection reminders
      </h2>
      <Toggle checked={on} disabled={save.isPending} onChange={() => save.mutate(on ? null : Number(shown) || 3)} label="Auto-send a selection reminder if photos are not selected in time" />
      <form className="rm-auto-row" onSubmit={submit}>
        <label htmlFor="rm-auto-days">Send it if photos are not selected within</label>
        <input id="rm-auto-days" type="number" min={1} max={60} value={shown} onChange={(e) => setDays(e.target.value)} disabled={!on || save.isPending} />
        <span>days of sending</span>
        {on && days !== null && Number(days) !== current && (
          <button type="submit" className="btn btn-sm btn-primary" disabled={save.isPending}>
            Save
          </button>
        )}
      </form>
      {error && <p className="field-error">{error}</p>}
      <p className="muted rm-note">Uses your “Selection pending” template and 1 WhatsApp credit. Sent once per project, only while the gallery is open.</p>
    </section>
  )
}
