// One-time backfill, run at startup by prisma/seed-production.ts (Update A): every existing booking gets the
// reminders it is missing for the studio's currently Active Customer templates (Auto and Manual), each at its
// own timing against the booking's real dates. A time that has already passed is made Overdue (shown clearly,
// never sent on its own, never moved to "now"). A booking that already has a reminder for a template (made by
// it, deleted by the studio, or picked by hand from the studio's copy of the same default) is left alone, and
// nothing existing is changed or removed. Runs once (remembered); only with DEFAULT_TEMPLATES_ENABLED on.
// undoBookingReminderBackfill removes the reminders it made that are still unsent.

import type { Prisma, PrismaClient } from '@prisma/client'
import { config } from '../config'
import type { UsageService } from '../core/usage.service'
import type { PrismaService } from '../prisma/prisma.service'
import { DefaultTemplatesService, type BookingBackfillReport } from './default-templates.service'

export const BOOKING_BACKFILL_KEY = 'backfill_booking_reminders_v1'

/** Runs once (remembered); null when it had already run or default templates are off. */
export async function backfillBookingReminders(prisma: PrismaClient, now = new Date()): Promise<BookingBackfillReport | null> {
  if (!config().DEFAULT_TEMPLATES_ENABLED) return null
  if (await prisma.platformSetting.findUnique({ where: { key: BOOKING_BACKFILL_KEY } })) return null
  // The service only needs the database here (no request, no usage limits).
  const templates = new DefaultTemplatesService(prisma as unknown as PrismaService, {} as UsageService)
  const report = await templates.backfillBookings(now)
  await prisma.platformSetting.create({
    data: { key: BOOKING_BACKFILL_KEY, value: { at: now.toISOString(), bookings: report.bookings, created: report.created, overdue: report.overdue, ids: report.ids } as Prisma.InputJsonObject },
  })
  return report
}

/** Removes the reminders the backfill made that are still unsent (Scheduled, Overdue, Paused), then forgets it ran. */
export async function undoBookingReminderBackfill(prisma: PrismaClient): Promise<number | null> {
  const row = await prisma.platformSetting.findUnique({ where: { key: BOOKING_BACKFILL_KEY } })
  if (!row) return null
  const ids = ((row.value as { ids?: string[] }).ids ?? []).filter((id) => typeof id === 'string')
  let removed = 0
  for (let i = 0; i < ids.length; i += 500) {
    const r = await prisma.reminder.deleteMany({ where: { id: { in: ids.slice(i, i + 500) }, status: { in: ['SCHEDULED', 'OVERDUE', 'PAUSED'] } } })
    removed += r.count
  }
  await prisma.platformSetting.delete({ where: { key: BOOKING_BACKFILL_KEY } })
  return removed
}
