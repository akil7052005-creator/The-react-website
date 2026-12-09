import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { Reminder, ReminderTemplate } from '@prisma/client'
import {
  DEFAULT_REMINDER_TEMPLATES,
  ERROR_CODES,
  missingValuesMessage,
  NO_CREDIT_ERROR,
  REMINDER_CREDIT_COST,
  REMINDER_MAX_ATTEMPTS,
  reminderRetryDelayMs,
  todayIST,
  usedPlaceholders,
} from '@weddyzone/shared'
import { AppError, conflict, notFound } from '../common/errors'
import { toDate } from '../common/util'
import { config } from '../config'
import { LedgerService } from '../core/ledger.service'
import { waLink } from '../core/messaging.service'
import { PlatformWhatsAppService } from '../infra/platform-whatsapp.service'
import { PrismaService } from '../prisma/prisma.service'
import { writeLog } from '../selections/selection-log'
import { MESSAGE_KEY, ReminderContextService } from './reminder-context'

const MINUTE = 60_000
const DAY = 86_400_000
/** A reminder stuck in SENDING this long (the server stopped mid-send) is never sent again: it fails. */
const STUCK_SENDING_MS = 10 * MINUTE
const BATCH = 100

export interface ReminderRunReport {
  due: number
  sent: number
  ready: number
  retried: number
  failed: number
  cancelled: number
  autoCreated: number
}

type WithTemplate = Reminder & { template: ReminderTemplate | null }

/**
 * Sends reminders when they are due. Every minute it picks Scheduled reminders whose time has come,
 * locks each one (Scheduled → Sending in one atomic update, so a reminder goes out at most once, even
 * with two servers), re-checks that it should still go (not deleted, not paid, photos not selected),
 * fills its placeholders and:
 *  - with the WhatsApp Business API set up and the template approved, sends it and charges the
 *    studio's WhatsApp credits (retried up to 3 times, then Failed with the reason);
 *  - otherwise marks it "Ready to send": the studio taps Send on WhatsApp, which opens the message in
 *    their own WhatsApp and charges the credit, the same as the app's other WhatsApp messages.
 */
@Injectable()
export class ReminderSenderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Reminders')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly whatsapp: PlatformWhatsAppService,
    private readonly context: ReminderContextService,
  ) {}

  onApplicationBootstrap() {
    const c = config()
    if (!c.JOBS_ENABLED || c.NODE_ENV === 'test') return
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
      if (r.due || r.autoCreated) this.logger.log(`Reminders: ${r.sent} sent, ${r.ready} ready, ${r.retried} retrying, ${r.failed} failed, ${r.cancelled} cancelled, ${r.autoCreated} auto-created`)
    } catch (e) {
      this.logger.error(`Reminder run failed: ${(e as Error).stack ?? e}`)
    } finally {
      this.running = false
    }
  }

  /** True when reminders can go out on their own (otherwise the studio taps Send). */
  autoSendAvailable() {
    return this.whatsapp.isConfigured()
  }

  /** One pass. `now` is injectable for tests. */
  async run(now = new Date()): Promise<ReminderRunReport> {
    const report: ReminderRunReport = { due: 0, sent: 0, ready: 0, retried: 0, failed: 0, cancelled: 0, autoCreated: 0 }
    await this.failStuck(now)
    report.autoCreated = await this.createAutoSelectionReminders(now)
    const due = await this.prisma.reminder.findMany({
      where: { status: 'SCHEDULED', deletedAt: null, nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: BATCH,
      select: { id: true },
    })
    for (const { id } of due) {
      const outcome = await this.process(id, now)
      if (!outcome) continue
      report.due++
      report[outcome]++
    }
    return report
  }

  /** Locks and sends one due reminder. Returns what happened, or null when another run had it. */
  async process(id: string, now = new Date()): Promise<'sent' | 'ready' | 'retried' | 'failed' | 'cancelled' | null> {
    const locked = await this.prisma.reminder.updateMany({
      where: { id, status: 'SCHEDULED', deletedAt: null, nextAttemptAt: { lte: now } },
      data: { status: 'SENDING' },
    })
    if (locked.count === 0) return null
    const r = await this.prisma.reminder.findUniqueOrThrow({ where: { id }, include: { template: true } })
    try {
      return await this.deliver(r, now)
    } catch (e) {
      // Unexpected: never leave it locked. It is not retried automatically (it may have been sent).
      await this.finish(r.id, { status: 'FAILED', error: `Not sent: ${(e as Error).message}`.slice(0, 500) })
      this.logger.error(`Reminder ${r.id} failed: ${(e as Error).stack ?? e}`)
      return 'failed'
    }
  }

  private async deliver(r: WithTemplate, now: Date) {
    const ctx = await this.context.load(r)
    if (ctx.cancel) {
      await this.finish(r.id, { status: 'CANCELLED', error: ctx.cancel })
      return 'cancelled' as const
    }
    const { text, missing } = this.context.render(r.body, r.type, ctx)
    if (missing.length) {
      await this.finish(r.id, { status: 'FAILED', error: missingValuesMessage(missing), renderedMessage: text })
      return 'failed' as const
    }
    const studio = await this.prisma.studio.findUniqueOrThrow({ where: { id: r.studioId }, select: { creditBalance: true } })
    if (studio.creditBalance < REMINDER_CREDIT_COST) {
      await this.finish(r.id, { status: 'FAILED', error: NO_CREDIT_ERROR, renderedMessage: text })
      return 'failed' as const
    }

    const providerName = this.providerTemplate(r)
    if (!providerName) {
      // Sent from the studio's own WhatsApp: wait for the tap.
      await this.finish(r.id, { status: 'READY', renderedMessage: text, error: null })
      return 'ready' as const
    }

    const attempts = r.attempts + 1
    try {
      const params = usedPlaceholders(r.body, r.type).map((k) => ctx.values[k] ?? '')
      await this.whatsapp.sendTemplate(r.phone, providerName, params)
    } catch (e) {
      const error = (e as Error).message.slice(0, 500)
      if (attempts >= REMINDER_MAX_ATTEMPTS) {
        await this.finish(r.id, { status: 'FAILED', attempts, error, renderedMessage: text })
        this.logger.warn(`Reminder ${r.id} failed after ${attempts} attempts: ${error}`)
        return 'failed' as const
      }
      await this.finish(r.id, { status: 'SCHEDULED', attempts, error, nextAttemptAt: new Date(now.getTime() + reminderRetryDelayMs(attempts)) })
      return 'retried' as const
    }
    await this.markSent(r, text, { attempts, sentById: null, actor: 'SYSTEM' })
    return 'sent' as const
  }

  /** The approved provider template to send through, or null to send from the studio's WhatsApp. */
  private providerTemplate(r: WithTemplate): string | null {
    const t = r.template
    if (!this.whatsapp.isConfigured() || !t || t.approvalStatus !== 'APPROVED' || !t.providerTemplateName) return null
    // An approved template is sent exactly as approved: a reminder whose wording was edited isn't.
    return r.body === t.body ? t.providerTemplateName : null
  }

  /**
   * "Send on WhatsApp" for a Ready (or Overdue) reminder: charges the credit, logs the message and marks it Sent.
   * Returns the text and number to open in the studio's WhatsApp.
   */
  async sendManually(studioId: string, userId: string, id: string) {
    const r = await this.prisma.reminder.findFirst({ where: { id, studioId, deletedAt: null }, include: { template: true } })
    if (!r) throw notFound('Reminder')
    const before = r.status === 'OVERDUE' ? 'OVERDUE' : 'READY'
    const locked = await this.prisma.reminder.updateMany({ where: { id, studioId, status: before }, data: { status: 'SENDING' } })
    if (locked.count === 0) throw conflict(r.status === 'SENT' ? 'This reminder was already sent.' : 'Only a reminder that is ready can be sent.')
    try {
      const ctx = await this.context.load(r)
      if (ctx.cancel) {
        await this.finish(r.id, { status: 'CANCELLED', error: ctx.cancel })
        throw conflict(`Not sent: ${ctx.cancel}.`)
      }
      const { text, missing } = this.context.render(r.body, r.type, ctx)
      if (missing.length) {
        await this.finish(r.id, { status: 'FAILED', error: missingValuesMessage(missing), renderedMessage: text })
        throw conflict(missingValuesMessage(missing))
      }
      await this.markSent(r, text, { attempts: r.attempts + 1, sentById: userId, actor: 'STUDIO' })
      return { text, phone: r.phone }
    } catch (e) {
      if (e instanceof AppError && e.code === ERROR_CODES.INSUFFICIENT_CREDITS) {
        await this.finish(r.id, { status: 'FAILED', error: NO_CREDIT_ERROR })
      } else if (!(e instanceof AppError)) {
        await this.finish(r.id, { status: before }) // try again later
      }
      throw e
    }
  }

  /** Logs the message, charges the credit and marks the reminder Sent, in one transaction. */
  private async markSent(r: Reminder, text: string, opts: { attempts: number; sentById: string | null; actor: 'STUDIO' | 'SYSTEM' }) {
    await this.prisma.$transaction(async (tx) => {
      const message = await tx.whatsAppMessage.create({
        data: {
          studioId: r.studioId,
          templateKey: MESSAGE_KEY[r.type],
          toName: r.toName,
          toPhone: r.phone,
          body: text,
          link: waLink(r.phone, text),
          credits: REMINDER_CREDIT_COST,
          status: 'SENT',
          refType: 'reminder',
          refId: r.id,
        },
      })
      // Throws INSUFFICIENT_CREDITS (rolling all of this back) when the balance is too low.
      await this.ledger.applyCredits(tx, r.studioId, -REMINDER_CREDIT_COST, 'MESSAGE', { type: 'message', id: message.id })
      await tx.reminder.update({
        where: { id: r.id },
        data: { status: 'SENT', sentAt: new Date(), sentById: opts.sentById, attempts: opts.attempts, renderedMessage: text, messageId: message.id, error: null },
      })
      if (r.selectionId) {
        await tx.selection.update({ where: { id: r.selectionId }, data: { lastRemindedAt: new Date() } })
        await writeLog(tx, r.selectionId, opts.actor, 'Reminder sent', `To ${r.toName}${r.auto || r.source === 'auto' ? ' (automatic)' : ''}`)
      }
    })
    this.logger.log(`Reminder ${r.id} (${r.type}) sent to ${r.toName} by ${opts.sentById ?? 'the scheduler'}`)
  }

  private finish(id: string, data: Partial<Pick<Reminder, 'status' | 'error' | 'attempts' | 'renderedMessage' | 'nextAttemptAt'>>) {
    return this.prisma.reminder.update({ where: { id }, data })
  }

  /** Reminders left in Sending by a stopped server: failed, never re-sent (it may have gone out). */
  private async failStuck(now: Date) {
    await this.prisma.reminder.updateMany({
      where: { status: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STUCK_SENDING_MS) } },
      data: { status: 'FAILED', error: 'Interrupted while sending. Not sent again, to avoid a duplicate.' },
    })
  }

  /**
   * Photo Selection studio default (off unless the studio turned it on): one reminder for a project
   * whose photos were sent X days ago and still aren't selected.
   */
  async createAutoSelectionReminders(now = new Date()): Promise<number> {
    const studios = await this.prisma.studio.findMany({
      where: { selectionAutoReminderDays: { not: null }, removedAt: null },
      select: { id: true, selectionAutoReminderDays: true },
    })
    let created = 0
    for (const st of studios) {
      const cutoff = new Date(now.getTime() - st.selectionAutoReminderDays! * DAY)
      const rows = await this.prisma.selection.findMany({
        where: {
          studioId: st.id,
          deletedAt: null,
          status: { in: ['SENT', 'IN_PROGRESS'] },
          sharedAt: { lte: cutoff },
          deadline: { gte: toDate(todayIST(now)) },
          reminders: { none: { auto: true } },
        },
        select: { id: true, event: { select: { client: { select: { name: true, phone: true } } } } },
        take: BATCH,
      })
      if (!rows.length) continue
      const template = await this.selectionTemplate(st.id)
      for (const s of rows) {
        if (!s.event.client.phone) continue
        await this.prisma.reminder.create({
          data: {
            studioId: st.id,
            type: 'PHOTO_SELECTION',
            refId: s.id,
            selectionId: s.id,
            templateId: template.id,
            body: template.body,
            toName: s.event.client.name,
            phone: s.event.client.phone,
            sendAt: now,
            nextAttemptAt: now,
            auto: true,
          },
        })
        created++
      }
    }
    return created
  }

  private async selectionTemplate(studioId: string) {
    const def = DEFAULT_REMINDER_TEMPLATES.find((t) => t.key === 'SELECTION_PENDING')!
    const found = await this.prisma.reminderTemplate.findUnique({ where: { studioId_defaultKey: { studioId, defaultKey: def.key } } })
    if (found) return found
    return this.prisma.reminderTemplate.upsert({
      where: { studioId_defaultKey: { studioId, defaultKey: def.key } },
      update: {},
      create: { studioId, audience: def.audience, name: def.name, nameKey: def.name.toLowerCase(), body: def.body, defaultKey: def.key },
    })
  }
}
