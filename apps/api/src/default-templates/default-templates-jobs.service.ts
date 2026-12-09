import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { config } from '../config'
import { NotificationsService } from '../core/notifications.service'
import { PrismaService } from '../prisma/prisma.service'
import { readVars } from '../reminders/reminder-context'
import { DefaultTemplatesService } from './default-templates.service'

const MINUTE = 60_000
const BATCH = 100

export interface DtRunReport {
  created: number
  moved: number
  cancelled: number
  notifiedStudios: number
}

/**
 * Every minute (only with DEFAULT_TEMPLATES_ENABLED and JOBS_ENABLED): automatic reminders for new
 * bookings, moving them when an event date changes, cancelling held ones of deleted bookings, and a bell
 * notification when automatic reminders become "Ready to send". Sending itself stays with the existing
 * reminder scheduler. Tests call run() directly.
 */
@Injectable()
export class DefaultTemplatesJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DefaultTemplates')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: DefaultTemplatesService,
    private readonly notifications: NotificationsService,
  ) {}

  onApplicationBootstrap() {
    const c = config()
    if (!c.DEFAULT_TEMPLATES_ENABLED || !c.JOBS_ENABLED || c.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), MINUTE)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      const r = await this.run()
      if (r.created || r.moved || r.cancelled || r.notifiedStudios) this.log.log(`Auto reminders: ${r.created} made, ${r.moved} bookings re-dated, ${r.cancelled} cancelled, ${r.notifiedStudios} studios told`)
    } catch (e) {
      this.log.error(`Auto reminder run failed: ${(e as Error).stack ?? e}`)
    } finally {
      this.running = false
    }
  }

  async run(now = new Date()): Promise<DtRunReport> {
    const report: DtRunReport = { created: 0, moved: 0, cancelled: 0, notifiedStudios: 0 }
    const s = await this.templates.settings()

    // New bookings that have no reminders yet: one per Active Customer template (Manual ones always; Auto
    // ones while auto-sending is on, for bookings created after it was turned on).
    const fresh = await this.prisma.booking.findMany({
      where: { deletedAt: null, createdAt: { gte: s.remindersSinceAt }, autoSync: { is: null } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    })
    for (const b of fresh) report.created += await this.templates.syncOne(b, s, now)

    // Photo selection: photos just sent, a gallery about to close, a selection just submitted.
    report.created += await this.templates.syncSelections(s, now)

    // Event date changed since the reminders were made.
    const changed = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT b.id FROM bookings b JOIN booking_auto_sync s ON s.booking_id = b.id
      WHERE b.deleted_at IS NULL AND b.event_date <> s.event_date LIMIT ${BATCH}`
    for (const { id } of changed) {
      const b = await this.prisma.booking.findUniqueOrThrow({ where: { id } })
      report.created += await this.templates.syncOne(b, s, now)
      report.moved++
    }

    // Held (Paused) reminders of a deleted booking (deleting a booking already cancels the scheduled ones).
    const gone = await this.prisma.reminder.updateMany({
      where: { source: 'auto', status: 'PAUSED', booking: { deletedAt: { not: null } } },
      data: { status: 'CANCELLED', error: 'Booking was deleted' },
    })
    report.cancelled += gone.count

    report.notifiedStudios = await this.notifyReady(now)
    return report
  }

  /** "<n> reminders ready to send": one bell notification per studio for automatic reminders that became Ready. */
  private async notifyReady(now: Date) {
    const ready = await this.prisma.reminder.findMany({
      where: { source: 'auto', status: 'READY', readyNotifiedAt: null, deletedAt: null },
      select: { id: true, studioId: true, type: true, vars: true },
      take: 1000,
    })
    const byStudio = new Map<string, string[]>()
    const photoOnly = new Map<string, boolean>()
    const teamOnly = new Map<string, boolean>()
    for (const r of ready) {
      byStudio.set(r.studioId, [...(byStudio.get(r.studioId) ?? []), r.id])
      photoOnly.set(r.studioId, (photoOnly.get(r.studioId) ?? true) && r.type === 'PHOTO_SELECTION')
      teamOnly.set(r.studioId, (teamOnly.get(r.studioId) ?? true) && readVars(r.vars).team === true)
    }
    for (const [studioId, ids] of byStudio) {
      const n = ids.length
      const photos = photoOnly.get(studioId) === true
      // "Team assigned" messages (Team template, Auto): their own words and link.
      const team = teamOnly.get(studioId) === true
      await this.notifications.notify(studioId, {
        type: 'REMINDERS_READY',
        title: `${n} reminder${n === 1 ? '' : 's'} ready to send`,
        body: team
          ? 'Team assigned messages: open Reminders → Team and tap Send on WhatsApp in the booking’s Messages.'
          : photos
            ? 'Automatic photo selection reminders: open Photo Selection and tap Send on WhatsApp in the project’s Reminder.'
            : 'Automatic reminders: tap Send on WhatsApp in Customer reminders.',
        link: team ? '/reminders/team' : photos ? '/photo-selection' : '/reminders/customers',
        icon: 'alarm',
      })
      await this.prisma.reminder.updateMany({ where: { id: { in: ids } }, data: { readyNotifiedAt: now } })
    }
    return byStudio.size
  }
}
