import { useQueryClient } from '@tanstack/react-query'
import { TEAM_RECIPIENT_LABELS, type BookingDto, type TeamMessageDto } from '@weddyzone/shared'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { istDateLabel, istTimeLabel } from '../reminders/remindersApi'
import { sendTeamMessage, useBookingTeam } from './teamApi'

// SCHEDULED and FAILED: "Team assigned" (Team template) messages only.
const TONE = { READY: 'pill-warning', SENT: 'pill-success', CANCELLED: 'pill-neutral', SCHEDULED: 'pill-info', FAILED: 'pill-danger' } as const
const LABEL = { READY: 'Ready to send', SENT: 'Sent', CANCELLED: 'Cancelled', SCHEDULED: 'Scheduled', FAILED: 'Not sent' } as const

/** Team messages (type Team): recipient, message, status and time; Ready ones have Send on WhatsApp. */
export function TeamMessagesList({ messages, live }: { messages: TeamMessageDto[]; live?: boolean }) {
  const qc = useQueryClient()
  const [sent, setSent] = useState<Record<string, TeamMessageDto>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const rows = messages.map((m) => sent[m.id] ?? m)

  const send = async (m: TeamMessageDto) => {
    setBusy(m.id)
    try {
      const r = await sendTeamMessage(m)
      setSent((cur) => ({ ...cur, [m.id]: r.message }))
      toast.success(`Opening WhatsApp for ${m.toName}…`)
      await qc.invalidateQueries({ queryKey: ['reminders'] })
    } catch (e) {
      if (isApiError(e) && e.code === 'INSUFFICIENT_CREDITS') {
        toast.error('Not enough WhatsApp credit', { action: { label: 'Buy credit', onClick: () => window.location.assign('/whatsapp-credit') } })
      } else toastError(e)
    } finally {
      setBusy(null)
    }
  }

  // A scheduled team reminder (added on Reminders → Team) can be cancelled before it goes.
  const cancel = async (m: TeamMessageDto) => {
    setBusy(m.id)
    try {
      await api.delete(`/reminders/${m.id}`)
      toast.success(`Reminder to ${m.toName} cancelled`)
      await qc.invalidateQueries({ queryKey: ['reminders'] })
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }

  if (!rows.length) return <p className="muted rm-empty-line">No team messages yet.</p>
  return (
    <div className="table-wrap">
      <table className="table rm-table" data-testid={live ? 'team-send-table' : 'team-messages-table'}>
        <thead>
          <tr>
            <th>To</th>
            <th>Message</th>
            <th>Status</th>
            <th className="rm-c-act">Send</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.id}>
              <td>
                <strong className="rm-name">{m.toName}</strong>
                <span className="rm-sub">
                  {TEAM_RECIPIENT_LABELS[m.kind]} · {m.phone}
                </span>
              </td>
              <td className="rm-msg-cell">{m.message}</td>
              <td className="rm-nowrap">
                <span className={`pill ${TONE[m.status]}`}>{LABEL[m.status]}</span>
                <span className="rm-sub">
                  {m.sentAt ? `${istDateLabel(m.sentAt)}, ${istTimeLabel(m.sentAt)}` : `${istDateLabel(m.createdAt)}, ${istTimeLabel(m.createdAt)}`}
                </span>
                {m.status !== 'SENT' && m.error && <span className="rm-sub rm-error">{m.error}</span>}
              </td>
              <td className="rm-c-act">
                {m.status === 'READY' && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => void send(m)} disabled={busy !== null} aria-label={`Send on WhatsApp to ${m.toName}`}>
                    <i className="bi bi-whatsapp" aria-hidden="true" /> Send
                  </button>
                )}
                {m.status === 'SCHEDULED' && m.source === 'template' && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void cancel(m)} disabled={busy !== null} aria-label={`Cancel reminder to ${m.toName}`}>
                    Cancel
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** In the booking's Reminders popup: the team and its messages. */
export function BookingTeamSection({ booking, assigned }: { booking: BookingDto; assigned: boolean }) {
  const team = useBookingTeam(booking.id, assigned)
  if (!assigned || !team.data) return null
  const t = team.data
  return (
    <section className="tm-section" aria-label="Team messages">
      <h3>Team</h3>
      <p className="muted">
        Captain: <strong>{t.captain.name}</strong> ({t.captain.phone})
        {t.members.length > 0 && <> · {t.members.map((m) => `${m.name} (${m.category})`).join(', ')}</>}
      </p>
      <TeamMessagesList messages={[...t.messages].reverse()} />
    </section>
  )
}
