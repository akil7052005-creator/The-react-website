import type { ReminderAudience, ReminderDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { toastError } from '../../lib/query'
import { formatDate, formatMoney } from '../../utils/format'
import { useConfirm } from '../Modal'
import { api } from '../../lib/api'
import { istDateLabel, istTimeLabel, reminderStatusPill, sendReminderOnWhatsApp, useRefreshReminders } from './remindersApi'

/** Status pill, the reason when it failed or was cancelled, and "Send on WhatsApp" when it's ready. */
export function ReminderStatusCell({ r }: { r: ReminderDto }) {
  const refresh = useRefreshReminders()
  const [busy, setBusy] = useState(false)
  const pill = reminderStatusPill(r.status)
  const send = async () => {
    setBusy(true)
    try {
      await sendReminderOnWhatsApp(r)
      toast.success(`Opening WhatsApp for ${r.toName}…`)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
      await refresh()
    }
  }
  return (
    <div className="rm-status">
      <span className={`pill ${pill.tone}`}>{pill.label}</span>
      {r.auto && <span className="rm-sub">Automatic</span>}
      {r.mode === 'MANUAL' && <span className="rm-sub">Manual</span>}
      {r.status === 'OVERDUE' && <span className="rm-sub rm-error">Its time had already passed. Send it now, edit its time, or delete it.</span>}
      {(r.status === 'FAILED' || r.status === 'CANCELLED') && r.error && r.error !== 'Deleted' && <span className="rm-sub rm-error">{r.error}</span>}
      {r.status === 'SCHEDULED' && r.attempts > 0 && r.error && <span className="rm-sub rm-error">Retrying: {r.error}</span>}
      {(r.status === 'READY' || r.status === 'OVERDUE') && (
        <button type="button" className="btn btn-sm rm-wa-btn" onClick={() => void send()} disabled={busy} aria-label={`Send on WhatsApp to ${r.toName}`}>
          <i className="bi bi-whatsapp" /> Send on WhatsApp
        </button>
      )}
    </div>
  )
}

/**
 * A booking's, staff member's or project's reminders. Edit / Delete only while Scheduled (or Overdue).
 * Columns: customer → Due; staff → Event; photo selection → history (no Edit/Delete).
 */
export function RemindersTable({ type, rows, onEdit }: { type: ReminderAudience; rows: ReminderDto[]; onEdit?: (r: ReminderDto) => void }) {
  const confirm = useConfirm()
  const refresh = useRefreshReminders()
  const actions = type !== 'PHOTO_SELECTION'
  const remove = (r: ReminderDto) =>
    confirm({
      title: 'Delete this reminder?',
      message: `The reminder for ${istDateLabel(r.sendAt)} at ${istTimeLabel(r.sendAt)} won't be sent.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.delete(`/reminders/${r.id}`)
          await refresh()
          toast.success('Reminder deleted')
        } catch (e) {
          toastError(e)
          throw e
        }
      },
    })
  return (
    <div className="table-wrap">
      <table className="table rm-table" data-testid="reminders-table">
        <thead>
          <tr>
            <th className="rm-c-sno">S.No</th>
            {type === 'PHOTO_SELECTION' ? (
              <>
                <th>Date</th>
                <th>Time</th>
                <th>Message</th>
              </>
            ) : (
              <>
                <th>Message</th>
                <th>{type === 'CUSTOMER' ? 'Due' : 'Event'}</th>
                <th>Date</th>
                <th>Time</th>
              </>
            )}
            <th>Status</th>
            {actions && (
              <>
                <th className="rm-c-act">Edit</th>
                <th className="rm-c-act">Delete</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const scheduled = r.status === 'SCHEDULED' || r.status === 'OVERDUE'
            const date = <td className="rm-nowrap">{istDateLabel(r.sentAt ?? r.sendAt)}</td>
            const time = <td className="rm-nowrap">{istTimeLabel(r.sentAt ?? r.sendAt)}</td>
            const message = (
              <td className="rm-msg-cell">
                {r.message}
                {type === 'STAFF' && <span className="rm-sub">To {r.toName}</span>}
              </td>
            )
            return (
              <tr key={r.id}>
                <td className="rm-c-sno">{i + 1}</td>
                {type === 'PHOTO_SELECTION' ? (
                  <>
                    {date}
                    {time}
                    {message}
                  </>
                ) : (
                  <>
                    {message}
                    <td className="rm-nowrap">
                      {type === 'CUSTOMER' ? (r.duePaise === null ? '—' : formatMoney(r.duePaise)) : r.event ? (
                        <>
                          {r.event.name}
                          <span className="rm-sub">{formatDate(r.event.date)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    {date}
                    {time}
                  </>
                )}
                <td>
                  <ReminderStatusCell r={r} />
                </td>
                {actions && (
                  <>
                    <td className="rm-c-act">
                      <button className="icon-btn" disabled={!scheduled} onClick={() => onEdit?.(r)} aria-label={scheduled ? `Edit reminder ${i + 1}` : `Reminder ${i + 1} can't be edited (${r.status.toLowerCase()})`} title={scheduled ? undefined : 'Only scheduled reminders can be edited'}>
                        <i className="bi bi-pencil" />
                      </button>
                    </td>
                    <td className="rm-c-act">
                      <button className="icon-btn rm-danger" disabled={!scheduled} onClick={() => void remove(r)} aria-label={scheduled ? `Delete reminder ${i + 1}` : `Reminder ${i + 1} can't be deleted (${r.status.toLowerCase()})`} title={scheduled ? undefined : 'Only scheduled reminders can be deleted'}>
                        <i className="bi bi-trash" />
                      </button>
                    </td>
                  </>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
