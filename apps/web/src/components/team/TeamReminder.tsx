import { useQuery } from '@tanstack/react-query'
import type { BookingDto, ReminderListDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { ReminderForm } from '../reminders/ReminderForm'
import { CardSkeleton, ErrorState } from '../ui'
import { useBookingTeam } from './teamApi'

/**
 * Add reminder in a booking's Reminders popup (Assign team on): "Send to" the customer or an assigned team
 * member. A member's reminder is an ordinary Staff reminder about this booking (the existing logic), so
 * only members on the Staff list can be picked.
 */
export function TeamRecipientPicker({ booking, assigned, value, onChange }: { booking: BookingDto; assigned: boolean; value: string; onChange: (v: string) => void }) {
  const team = useBookingTeam(booking.id, assigned)
  if (!assigned || !team.data) return null
  const people = [{ ...team.data.captain, category: 'Captain' }, ...team.data.members]
  return (
    <div className="field tm-recipient">
      <label htmlFor="tm-send-to">Send to</label>
      <select id="tm-send-to" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="customer">Customer · {booking.customerName}</option>
        {people.map((p) => (
          <option key={p.id} value={p.staffId ?? `none:${p.id}`} disabled={!p.staffId}>
            {p.category} · {p.name}
            {p.staffId ? '' : ' (not in Staff list)'}
          </option>
        ))}
      </select>
    </div>
  )
}

/** A reminder to a team member: the existing Staff reminder form, with this booking as the event. */
export function TeamMemberReminderForm({ staffId, booking, onDone }: { staffId: string; booking: BookingDto; onDone: () => void }) {
  const ctx = useQuery({ queryKey: ['reminders', 'staff-reminders', staffId], queryFn: () => api.get<ReminderListDto>(`/staff/${staffId}/reminders`) })
  if (ctx.isPending) return <CardSkeleton rows={3} />
  if (ctx.isError) return <ErrorState error={ctx.error} onRetry={() => ctx.refetch()} />
  return <ReminderForm key={staffId} type="STAFF" createUrl={`/staff/${staffId}/reminders`} values={ctx.data.values} defaultBookingId={booking.id} onDone={onDone} onCancel={onDone} />
}
