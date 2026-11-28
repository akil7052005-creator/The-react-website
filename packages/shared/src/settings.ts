// Settings page: in-app notification groups a studio can turn off. Plan, payment and subscription
// alerts are not in any group: they always show, so a studio never misses an expiry or a failed payment.

import { z } from 'zod'
import type { NotificationType } from './enums'

export const NOTIFICATION_GROUPS = [
  { key: 'selections', label: 'Photo selections', hint: 'A customer picks or submits photos, or leaves album feedback', types: ['SELECTION_SUBMITTED', 'SELECTION_PICK', 'ALBUM_FEEDBACK'] },
  { key: 'payments', label: 'Payments and credits', hint: 'An invoice is paid, WhatsApp credits are added, a referral reward arrives', types: ['INVOICE_PAID', 'CREDITS_ADDED', 'REFERRAL_REWARD'] },
  { key: 'leads', label: 'Leads and support', hint: 'A website enquiry, or a reply on a support ticket', types: ['LEAD_RECEIVED', 'TICKET_REPLY'] },
  { key: 'events', label: 'Events', hint: 'A new event is created', types: ['EVENT_CREATED'] },
  { key: 'greetings', label: 'Festival greetings', hint: 'Wishes from Wedmanage on Diwali, Pongal, Christmas and other festivals', types: ['FESTIVAL_GREETING'] },
] as const satisfies readonly { key: string; label: string; hint: string; types: readonly NotificationType[] }[]

export type NotificationGroupKey = (typeof NOTIFICATION_GROUPS)[number]['key']
export type NotificationPrefsDto = Record<NotificationGroupKey, boolean>

/** Stored prefs (null or partial: missing = on) → every group on or off. */
export function notificationPrefs(stored: unknown): NotificationPrefsDto {
  const s = stored && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
  return Object.fromEntries(NOTIFICATION_GROUPS.map((g) => [g.key, s[g.key] !== false])) as NotificationPrefsDto
}

/** True when the studio turned off the group this notification type belongs to. */
export function isNotificationMuted(stored: unknown, type: string): boolean {
  const group = NOTIFICATION_GROUPS.find((g) => (g.types as readonly string[]).includes(type))
  return group ? notificationPrefs(stored)[group.key] === false : false
}

/** A group left out stays on (so an older page that doesn't know a newer group can still save). */
export const notificationPrefsSchema = z.object(
  Object.fromEntries(NOTIFICATION_GROUPS.map((g) => [g.key, z.boolean().optional()])) as Record<NotificationGroupKey, z.ZodOptional<z.ZodBoolean>>,
)
