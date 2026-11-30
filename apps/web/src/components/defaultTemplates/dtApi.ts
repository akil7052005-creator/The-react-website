import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AdminDefaultTemplatesDto, StudioDefaultTemplatesDto } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'

// Default reminder templates (DEFAULT_TEMPLATES_ENABLED). Everything here is unused while it is off.

export function useDtLive() {
  return useMeQuery({ cached: true }).data?.features.defaultTemplates === true
}

// Under ['reminders'] so the reminder pages' refresh reloads it too.
export const dtKeys = {
  studio: ['reminders', 'default-templates'] as const,
  admin: ['admin', 'default-templates'] as const,
}

export function useStudioDefaults() {
  const live = useDtLive()
  const q = useQuery({ queryKey: dtKeys.studio, queryFn: () => api.get<StudioDefaultTemplatesDto>('/default-templates'), enabled: live })
  return { live, ...q }
}

export function useAdminDefaults() {
  const live = useDtLive()
  const q = useQuery({ queryKey: dtKeys.admin, queryFn: () => api.get<AdminDefaultTemplatesDto>('/admin/default-templates'), enabled: live })
  return { live, ...q }
}

export function useRefreshAdminDefaults() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: dtKeys.admin })
}

/**
 * After a booking is saved: makes its automatic reminders at once (the server's job would within a
 * minute). Never blocks or fails the save.
 */
export async function syncBookingAutoReminders(live: boolean, bookingId: string) {
  if (!live) return
  await api.post(`/default-templates/bookings/${bookingId}/sync`).catch(() => undefined)
}
