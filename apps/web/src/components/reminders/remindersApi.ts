import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  REMINDER_STATUS_LABELS,
  type BookingDetailDto,
  type ReminderAudience,
  type ReminderDto,
  type RemindersStatusDto,
  type ReminderStatus,
  type ReminderTemplateDto,
} from '@weddyzone/shared'
import { api } from '../../lib/api'
import { whatsappSendUrl } from '../selection/sendMessage'

/** Everything under ['reminders'] is refreshed after any change. */
export const REMINDERS_KEY = ['reminders'] as const
export const refreshReminders = (qc: QueryClient) => qc.invalidateQueries({ queryKey: REMINDERS_KEY })

export function useRefreshReminders() {
  const qc = useQueryClient()
  return () => refreshReminders(qc)
}

export function useReminderTemplates(audience?: ReminderAudience) {
  return useQuery({
    queryKey: ['reminders', 'templates', audience ?? 'all'],
    queryFn: () => api.get<ReminderTemplateDto[]>('/reminder-templates', audience ? { audience } : {}),
  })
}

export function useRemindersStatus() {
  return useQuery({ queryKey: ['reminders', 'status'], queryFn: () => api.get<RemindersStatusDto>('/reminders/status') })
}

export function useBooking(id: string | null) {
  return useQuery({ queryKey: ['reminders', 'booking', id], queryFn: () => api.get<BookingDetailDto>(`/bookings/${id}`), enabled: Boolean(id) })
}

export interface BookingOption {
  id: string
  customerName: string
  eventName: string
  eventDate: string
}

export function useBookingOptions() {
  return useQuery({ queryKey: ['reminders', 'booking-options'], queryFn: () => api.get<BookingOption[]>('/bookings/options') })
}

const STATUS_TONE: Record<ReminderStatus, string> = {
  SCHEDULED: 'pill-info',
  SENDING: 'pill-info',
  READY: 'pill-warning',
  SENT: 'pill-success',
  FAILED: 'pill-danger',
  CANCELLED: 'pill-neutral',
}

export const reminderStatusPill = (s: ReminderStatus) => ({ tone: STATUS_TONE[s], label: REMINDER_STATUS_LABELS[s] })

/** A moment in India: "22 Nov 2026" and "6:30 PM". */
export function istDateLabel(iso: string) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
}
export function istTimeLabel(iso: string) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)).toUpperCase()
}

/**
 * "Send on WhatsApp" for a Ready reminder. The window is opened inside the click (so popup blockers
 * allow it), then pointed at WhatsApp once the server has charged the credit and marked it Sent.
 */
export async function sendReminderOnWhatsApp(r: Pick<ReminderDto, 'id'>, opened?: Window | null) {
  const win = opened === undefined ? window.open('', '_blank') : opened
  try {
    const res = await api.post<{ text: string; phone: string; reminder: ReminderDto }>(`/reminders/${r.id}/send`)
    const url = whatsappSendUrl(res.phone, res.text)
    if (win) win.location.href = url
    else window.location.assign(url)
    return res
  } catch (e) {
    win?.close()
    throw e
  }
}
