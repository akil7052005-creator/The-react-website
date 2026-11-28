import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { FestivalGreeting } from '@prisma/client'
import { isNotificationMuted, istDateTime, type FestivalGreetingDto, type FestivalGreetingListDto, type FestivalGreetingOutput } from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { config } from '../config'
import { PrismaService } from '../prisma/prisma.service'

const MINUTE = 60_000
/** A greeting left in Sending this long (the server stopped mid-way) is picked up again; dedupe keys stop doubles. */
const STUCK_MS = 10 * MINUTE

export const greetingDto = (g: FestivalGreeting): FestivalGreetingDto => ({
  id: g.id,
  title: g.title,
  message: g.message,
  icon: g.icon,
  sendAt: g.sendAt.toISOString(),
  status: g.status,
  sentAt: g.sentAt?.toISOString() ?? null,
  recipientCount: g.recipientCount,
  createdAt: g.createdAt.toISOString(),
})

/**
 * Festival greetings from Wedmanage to every studio. At its time (checked every minute) a greeting
 * becomes one in-app notification in each studio's bell. A studio that turned "Festival greetings"
 * off in Settings → Notifications doesn't get it. Each studio gets a greeting at most once: the
 * notification's dedupe key is festival:<greeting>:<studio>.
 */
@Injectable()
export class FestivalGreetingsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('FestivalGreetings')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(private readonly prisma: PrismaService) {}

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
      await this.run()
    } catch (e) {
      this.logger.error(`Festival greetings failed: ${(e as Error).stack ?? e}`)
    } finally {
      this.running = false
    }
  }

  /** Studios a greeting goes to: not removed, and festival greetings not turned off. */
  private async recipients() {
    const studios = await this.prisma.studio.findMany({ where: { removedAt: null, purgedAt: null }, select: { id: true, notificationPrefs: true } })
    return studios.filter((s) => !isNotificationMuted(s.notificationPrefs, 'FESTIVAL_GREETING')).map((s) => s.id)
  }

  async list(): Promise<FestivalGreetingListDto> {
    const [rows, studios] = await Promise.all([
      this.prisma.festivalGreeting.findMany({ where: { deletedAt: null }, orderBy: [{ sendAt: 'desc' }] }),
      this.recipients(),
    ])
    return { data: rows.map(greetingDto), studioCount: studios.length }
  }

  private async scheduled(id: string) {
    const g = await this.prisma.festivalGreeting.findFirst({ where: { id, deletedAt: null } })
    if (!g) throw notFound('Greeting')
    if (g.status !== 'SCHEDULED') throw conflict('Only a scheduled greeting can be changed')
    return g
  }

  private sendAt(input: FestivalGreetingOutput, now = new Date()) {
    if (input.sendNow) return now
    const at = istDateTime(input.date!, input.time!)
    if (at.getTime() <= now.getTime()) throw badRequest('Pick a time later than now', { time: 'Pick a time later than now' })
    return at
  }

  async create(userId: string, input: FestivalGreetingOutput) {
    const g = await this.prisma.festivalGreeting.create({
      data: { title: input.title, message: input.message, icon: input.icon, sendAt: this.sendAt(input), createdById: userId },
    })
    if (input.sendNow) await this.deliver(g.id)
    return greetingDto(await this.prisma.festivalGreeting.findUniqueOrThrow({ where: { id: g.id } }))
  }

  async update(id: string, input: FestivalGreetingOutput) {
    await this.scheduled(id)
    const done = await this.prisma.festivalGreeting.updateMany({
      where: { id, status: 'SCHEDULED', deletedAt: null },
      data: { title: input.title, message: input.message, icon: input.icon, sendAt: this.sendAt(input) },
    })
    if (done.count === 0) throw conflict('Only a scheduled greeting can be changed')
    if (input.sendNow) await this.deliver(id)
    return greetingDto(await this.prisma.festivalGreeting.findUniqueOrThrow({ where: { id } }))
  }

  /** Cancels a scheduled greeting (kept, marked deleted). Sent greetings stay in the studios' bells. */
  async remove(id: string) {
    const g = await this.scheduled(id)
    await this.prisma.festivalGreeting.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', deletedAt: new Date() } })
    return g
  }

  /** One pass: every greeting whose time has come. `now` is injectable for tests. */
  async run(now = new Date()) {
    // Picked up again if a server stopped while sending (no studio is notified twice).
    await this.prisma.festivalGreeting.updateMany({ where: { status: 'SENDING', updatedAt: { lt: new Date(now.getTime() - STUCK_MS) } }, data: { status: 'SCHEDULED' } })
    const due = await this.prisma.festivalGreeting.findMany({ where: { status: 'SCHEDULED', deletedAt: null, sendAt: { lte: now } }, select: { id: true } })
    let sent = 0
    for (const { id } of due) if (await this.deliver(id, now)) sent++
    return { due: due.length, sent }
  }

  /** Locks the greeting (Scheduled → Sending), notifies every studio once, then marks it Sent. */
  private async deliver(id: string, now = new Date()) {
    const locked = await this.prisma.festivalGreeting.updateMany({ where: { id, status: 'SCHEDULED', deletedAt: null, sendAt: { lte: now } }, data: { status: 'SENDING' } })
    if (locked.count === 0) return false
    const g = await this.prisma.festivalGreeting.findUniqueOrThrow({ where: { id } })
    const studios = await this.recipients()
    const sentAt = new Date()
    let created = 0
    for (let i = 0; i < studios.length; i += 500) {
      const res = await this.prisma.notification.createMany({
        data: studios.slice(i, i + 500).map((studioId) => ({
          studioId,
          type: 'FESTIVAL_GREETING',
          title: g.title,
          body: g.message,
          icon: g.icon,
          sentAt,
          dedupeKey: `festival:${g.id}:${studioId}`,
        })),
        skipDuplicates: true,
      })
      created += res.count
    }
    const total = await this.prisma.notification.count({ where: { type: 'FESTIVAL_GREETING', dedupeKey: { startsWith: `festival:${g.id}:` } } })
    await this.prisma.festivalGreeting.update({ where: { id }, data: { status: 'SENT', sentAt: g.sentAt ?? sentAt, recipientCount: total } })
    this.logger.log(`Festival greeting "${g.title}" sent to ${created} studio(s)`)
    return true
  }
}
