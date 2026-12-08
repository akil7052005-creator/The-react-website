import { useQuery } from '@tanstack/react-query'
import type { BookingTeamDto, Paginated, StaffDto, TeamCategoryDto, TeamDutyDto, TeamMessageDto, TeamTemplateDto } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api, isApiError } from '../../lib/api'
import { whatsappSendUrl } from '../selection/sendMessage'

// Assign team (ASSIGN_TEAM_ENABLED). Everything here is unused while it is off.

export function useTeamLive() {
  return useMeQuery({ cached: true }).data?.features.assignTeam === true
}

// Under ['reminders'] so the reminder pages' refresh reloads it too.
export const teamKeys = {
  all: ['reminders', 'team'] as const,
  categories: ['reminders', 'team', 'categories'] as const,
  templates: ['reminders', 'team', 'templates'] as const,
  booking: (id: string) => ['reminders', 'team', 'booking', id] as const,
}

export function useTeamAssignments(bookingIds: string[]) {
  const live = useTeamLive()
  const q = useQuery({
    queryKey: [...teamKeys.all, 'assignments', bookingIds],
    queryFn: () => api.get<string[]>('/team/assignments', { ids: bookingIds.join(',') }),
    enabled: live && bookingIds.length > 0,
  })
  return { live, assigned: new Set(q.data ?? []) }
}

export function useTeamDuties(staffIds: string[]) {
  const live = useTeamLive()
  const q = useQuery({
    queryKey: [...teamKeys.all, 'duties', staffIds],
    queryFn: () => api.get<TeamDutyDto[]>('/team/duties', { staffIds: staffIds.join(',') }),
    enabled: live && staffIds.length > 0,
  })
  return new Map((q.data ?? []).map((d) => [d.staffId, d]))
}

/** The booking's team; null when it has none yet. */
export function useBookingTeam(bookingId: string, enabled = true) {
  const live = useTeamLive()
  return useQuery({
    queryKey: teamKeys.booking(bookingId),
    queryFn: () => api.get<BookingTeamDto>(`/bookings/${bookingId}/team`).catch((e: unknown) => (isApiError(e) && e.status === 404 ? null : Promise.reject(e))),
    enabled: live && enabled,
  })
}

/** `enabled` false: the shared category list is used instead (SHARED_CATEGORIES_ENABLED), so this one isn't asked for. */
export function useTeamCategories(enabled = true) {
  return useQuery({ queryKey: teamKeys.categories, queryFn: () => api.get<TeamCategoryDto[]>('/team-categories'), enabled })
}

export function useTeamTemplates() {
  const live = useTeamLive()
  return useQuery({ queryKey: teamKeys.templates, queryFn: () => api.get<TeamTemplateDto[]>('/team/templates'), enabled: live })
}

/** The studio's Staff list, for picking a person (fills the phone). */
export function useStaffPicker() {
  return useQuery({ queryKey: ['reminders', 'staff', 'all'], queryFn: () => api.get<Paginated<StaffDto>>('/staff', { limit: 100 }) })
}

/**
 * "Send on WhatsApp" for a Ready team message: the window is opened inside the click (so popup blockers
 * allow it), then pointed at WhatsApp once the server has charged the credit and marked it Sent.
 */
export async function sendTeamMessage(m: TeamMessageDto) {
  const win = window.open('', '_blank')
  try {
    // A "Team assigned" (Team template) message is a reminder: the reminders' Send, then shown as Sent here.
    const res =
      m.source === 'template'
        ? await api.post<{ text: string; phone: string }>(`/reminders/${m.id}/send`).then((r) => ({ ...r, message: { ...m, status: 'SENT' as const, error: null, sentAt: new Date().toISOString() } }))
        : await api.post<{ text: string; phone: string; message: TeamMessageDto }>(`/team/messages/${m.id}/send`)
    const url = whatsappSendUrl(res.phone, res.text)
    if (win) win.location.href = url
    else window.location.assign(url)
    return res
  } catch (e) {
    win?.close()
    throw e
  }
}
