import { Injectable, Logger } from '@nestjs/common'
import { Prisma, type Booking, type DefaultTemplate, type StudioTemplateOverride } from '@prisma/client'
import {
  DT_SEED,
  DT_SEED_FIRST_KEYS,
  DT_SELECTION_TIMINGS,
  DT_TEAM_TIMING,
  dtAutoOk,
  dtBookingReminderAt,
  dtHasDays,
  dtEffective,
  dtIsSelectionTiming,
  dtSelectionSendAt,
  dtTimingError,
  dtTimingOk,
  isUneditedStudioSeed,
  reminderTemplateKey,
  type AdminDefaultTemplatesDto,
  type DefaultTemplateDto,
  type DefaultTemplateOutput,
  type DtBase,
  type DtEffective,
  type DtOverride,
  type DtOverrideOutput,
  type DtSeed,
  type DtSending,
  type DtTiming,
  type DtType,
  type StudioDefaultTemplateDto,
  type StudioDefaultTemplatesDto,
} from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { toIso } from '../common/util'
import { config } from '../config'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

const SETTINGS_KEY = 'default_templates'
const DAY = 86_400_000
const SELECTION_BATCH = 1000
const BACKFILL_BATCH = 200
const DT_SELECTION_TIMING_LIST = DT_SELECTION_TIMINGS

export interface DtSettings {
  autoSendingEnabled: boolean
  /** Automatic reminders are made only for bookings created after this. */
  autoSinceAt: Date
  /** Reminders (Auto and Manual) are made for every booking created after this (older ones: the one-time backfill). */
  remindersSinceAt: Date
}

export interface BookingBackfillReport {
  bookings: number
  created: number
  overdue: number
  /** Every reminder the backfill made (so it can be undone). */
  ids: string[]
  /** Bookings that got reminders: how many were added (and how many of those are Overdue), and how many the booking has now. */
  perBooking: { bookingId: string; customerName: string; added: number; overdue: number; total: number }[]
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

/** 404 when DEFAULT_TEMPLATES_ENABLED is off: the app is exactly as before. */
export function assertDefaultTemplatesOn() {
  if (!config().DEFAULT_TEMPLATES_ENABLED) throw notFound('Page')
}

function baseOf(t: DefaultTemplate): DtBase {
  return {
    type: t.type as DtType,
    message: t.message,
    timingType: t.timingType as DtTiming,
    days: t.days,
    defaultTime: t.defaultTime,
    sendingMode: t.sendingMode as DtSending,
    active: t.active,
  }
}

function overrideOf(o: StudioTemplateOverride | undefined): DtOverride | null {
  if (!o) return null
  return {
    message: o.message,
    timingType: o.timingType as DtTiming | null,
    days: o.days,
    defaultTime: o.defaultTime,
    sendingMode: o.sendingMode as DtSending | null,
    active: o.active,
  }
}

function adminDto(t: DefaultTemplate): DefaultTemplateDto {
  return { id: t.id, ...baseOf(t), name: t.name, updatedAt: t.updatedAt.toISOString() }
}

/**
 * Default reminder templates: the admin's list (seeded once), each studio's own changes on top, the
 * platform-wide auto-sending switch, and the automatic reminders made for new bookings. Automatic
 * reminders are ordinary reminders (source "auto"): the existing scheduler sends them exactly like the
 * others ("Ready to send", or through the WhatsApp Business API when it is set up), with the same
 * WhatsApp credit and the same checks at send time (booking deleted, fully paid).
 */
@Injectable()
export class DefaultTemplatesService {
  private readonly log = new Logger('DefaultTemplates')

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
  ) {}

  // ---------------------------------------------------------------- settings and seed

  /** The switch (and the first-time seed of the defaults). */
  async settings(): Promise<DtSettings> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: SETTINGS_KEY } })
    if (!row) return this.setup()
    await this.addNewSeeds(row.value)
    return this.readSettings(row.value)
  }

  /**
   * Defaults added after a platform was set up (the Photo selection ones) are created once; one the admin
   * deletes later does not come back. `seeded` in the setting remembers which were created.
   */
  private async addNewSeeds(value: Prisma.JsonValue) {
    const o = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
    const seeded = new Set<string>(Array.isArray(o.seeded) ? (o.seeded as string[]) : DT_SEED_FIRST_KEYS)
    const missing = DT_SEED.filter((s) => !seeded.has(s.seedKey))
    if (!missing.length) return
    for (const s of missing) await this.createSeed(s)
    await this.prisma.platformSetting.update({ where: { key: SETTINGS_KEY }, data: { value: { ...o, seeded: DT_SEED.map((s) => s.seedKey) } as Prisma.InputJsonObject } })
    this.log.log(`Default reminder templates added: ${missing.map((s) => s.name).join(', ')}`)
  }

  private async createSeed(s: DtSeed) {
    await this.prisma.defaultTemplate
      .create({
        data: {
          seedKey: s.seedKey,
          type: s.type,
          name: s.name,
          nameKey: reminderTemplateKey(s.name),
          message: s.message,
          timingType: s.timingType,
          days: s.days,
          defaultTime: s.defaultTime,
          sendingMode: s.sendingMode,
        },
      })
      .catch((e) => {
        if (!isUnique(e)) throw e
      })
  }

  private readSettings(v: Prisma.JsonValue): DtSettings {
    const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as { autoSendingEnabled?: boolean; autoSinceAt?: string; remindersSinceAt?: string }
    return { autoSendingEnabled: o.autoSendingEnabled !== false, autoSinceAt: new Date(o.autoSinceAt ?? 0), remindersSinceAt: new Date(o.remindersSinceAt ?? o.autoSinceAt ?? 0) }
  }

  /** First time on: seed the defaults, auto-sending On from now (existing bookings get nothing). */
  private async setup(now = new Date()): Promise<DtSettings> {
    for (const s of DT_SEED) await this.createSeed(s)
    const value = { autoSendingEnabled: true, autoSinceAt: now.toISOString(), remindersSinceAt: now.toISOString(), seeded: DT_SEED.map((s) => s.seedKey) }
    const row = await this.prisma.platformSetting.upsert({ where: { key: SETTINGS_KEY }, update: {}, create: { key: SETTINGS_KEY, value } })
    this.log.log('Default reminder templates set up')
    return this.readSettings(row.value)
  }

  // ---------------------------------------------------------------- admin

  async adminList(): Promise<AdminDefaultTemplatesDto> {
    const s = await this.settings()
    const rows = await this.prisma.defaultTemplate.findMany({ orderBy: [{ createdAt: 'asc' }] })
    return { autoSendingOn: s.autoSendingEnabled, templates: rows.map(adminDto) }
  }

  private async adminTemplate(id: string) {
    const t = await this.prisma.defaultTemplate.findUnique({ where: { id } })
    if (!t) throw notFound('Template')
    return t
  }

  private duplicateName(e: unknown): never {
    if (isUnique(e)) throw conflict('A template with this name already exists for this type', { name: 'A template with this name already exists for this type' })
    throw e
  }

  private data(input: DefaultTemplateOutput) {
    return {
      type: input.type,
      name: input.name,
      nameKey: reminderTemplateKey(input.name),
      message: input.message,
      timingType: input.timingType,
      days: dtHasDays(input.timingType) ? input.days : 0,
      defaultTime: input.defaultTime,
      sendingMode: dtAutoOk(input.type, input.timingType) ? input.sendingMode : 'MANUAL',
      active: input.active,
    }
  }

  async adminCreate(input: DefaultTemplateOutput) {
    await this.settings()
    const t = await this.prisma.defaultTemplate.create({ data: this.data(input) }).catch((e) => this.duplicateName(e))
    return adminDto(t)
  }

  /** A saved template keeps its type (studios' copies and reminders depend on it). */
  async adminUpdate(id: string, input: DefaultTemplateOutput) {
    const cur = await this.adminTemplate(id)
    if (input.type !== cur.type) throw badRequest('A saved template keeps its type', { type: 'A saved template keeps its type' })
    const t = await this.prisma.defaultTemplate.update({ where: { id }, data: this.data(input) }).catch((e) => this.duplicateName(e))
    return adminDto(t)
  }

  /**
   * Deletes a default. Studios that edited their own copy keep it, as their own template (Customer, Staff
   * and Photo selection). Reminders already made keep their message.
   */
  async adminDelete(id: string) {
    const t = await this.adminTemplate(id)
    const edited = await this.prisma.studioTemplateOverride.findMany({ where: { defaultTemplateId: id, message: { not: null } } })
    // Face recognition and Team templates have no studio template list to keep a copy in.
    const keeps = t.type === 'CUSTOMER' || t.type === 'STAFF' || t.type === 'PHOTO_SELECTION'
    if (keeps) {
      for (const o of edited) {
        for (const name of [t.name, `${t.name} (own copy)`.slice(0, 60), `${t.name.slice(0, 50)} ${o.id.slice(0, 6)}`]) {
          const made = await this.prisma.reminderTemplate
            .create({ data: { studioId: o.studioId, audience: t.type as 'CUSTOMER' | 'STAFF' | 'PHOTO_SELECTION', name, nameKey: reminderTemplateKey(name), body: o.message! } })
            .then(() => true)
            .catch((e) => {
              if (!isUnique(e)) throw e
              return false
            })
          if (made) break
        }
      }
    }
    await this.prisma.defaultTemplate.delete({ where: { id } })
    return { keptCopies: keeps ? edited.length : 0 }
  }

  /**
   * The platform switch. Off: no new automatic reminders, and the unsent ones are held (Paused). On:
   * held ones still in the future go back to Scheduled (the ones whose time passed are cancelled); only
   * bookings created from now on get automatic reminders.
   */
  async setAutoSending(on: boolean, userId: string | null, now = new Date()) {
    const cur = await this.settings()
    const raw = await this.prisma.platformSetting.findUnique({ where: { key: SETTINGS_KEY } })
    const kept = (raw?.value && typeof raw.value === 'object' && !Array.isArray(raw.value) ? raw.value : {}) as Record<string, unknown>
    const value = { ...kept, autoSendingEnabled: on, autoSinceAt: (on && !cur.autoSendingEnabled ? now : cur.autoSinceAt).toISOString() } as Prisma.InputJsonObject
    await this.prisma.platformSetting.update({ where: { key: SETTINGS_KEY }, data: { value, updatedById: userId } })
    if (!on) {
      const paused = await this.prisma.reminder.updateMany({ where: { source: 'auto', status: 'SCHEDULED', deletedAt: null }, data: { status: 'PAUSED' } })
      this.log.log(`Auto-sending turned off: ${paused.count} reminders paused`)
      return { autoSendingOn: false, paused: paused.count, resumed: 0, cancelled: 0 }
    }
    const [cancelled, resumed] = await this.prisma.$transaction([
      this.prisma.reminder.updateMany({
        where: { source: 'auto', status: 'PAUSED', deletedAt: null, OR: [{ sendAt: { lte: now } }, { booking: { deletedAt: { not: null } } }] },
        data: { status: 'CANCELLED', error: 'Its time passed while auto-sending was off' },
      }),
      this.prisma.$executeRaw`UPDATE reminders SET status = 'SCHEDULED', next_attempt_at = send_at, updated_at = now() WHERE source = 'auto' AND status = 'PAUSED' AND deleted_at IS NULL AND send_at > ${now}`,
    ])
    this.log.log(`Auto-sending turned on: ${resumed} resumed, ${cancelled.count} cancelled`)
    return { autoSendingOn: true, paused: 0, resumed, cancelled: cancelled.count }
  }

  // ---------------------------------------------------------------- studio

  /** Every default the studio can see (with its own changes), by id. */
  private async effectiveFor(studioId: string, type?: DtType): Promise<{ t: DefaultTemplate; e: DtEffective }[]> {
    const [rows, overrides] = await Promise.all([
      this.prisma.defaultTemplate.findMany({ where: type ? { type } : {}, orderBy: { createdAt: 'asc' } }),
      this.prisma.studioTemplateOverride.findMany({ where: { studioId } }),
    ])
    const byId = new Map(overrides.map((o) => [o.defaultTemplateId, o]))
    return rows
      .map((t) => ({ t, e: dtEffective(baseOf(t), overrideOf(byId.get(t.id))) }))
      // Turned off by the admin: gone for studios, unless they have their own edited copy.
      .filter(({ t, e }) => t.active || e.edited)
  }

  async studioList(studioId: string): Promise<StudioDefaultTemplatesDto> {
    const s = await this.settings()
    const [list, own] = await Promise.all([
      this.effectiveFor(studioId),
      this.prisma.reminderTemplate.findMany({ where: { studioId, defaultKey: { not: null } }, select: { id: true, defaultKey: true, name: true, body: true } }),
    ])
    const seedKeys = new Set(list.map(({ t }) => t.seedKey).filter(Boolean))
    const templates: StudioDefaultTemplateDto[] = list.map(({ t, e }) => ({ ...e, id: t.id, name: t.name, adminMessage: t.message }))
    return {
      autoSendingOn: s.autoSendingEnabled,
      templates,
      // An unedited seeded copy shows as the matching default (still there, untouched, for old reminders).
      linkedTemplateIds: own.filter((r) => isUneditedStudioSeed(r) && seedKeys.has(r.defaultKey)).map((r) => r.id),
    }
  }

  /** The studio's own changes; only the fields sent change (null = back to the admin's). */
  async override(studioId: string, id: string, input: DtOverrideOutput) {
    await this.usage.assertWritable(studioId)
    const visible = (await this.effectiveFor(studioId)).find(({ t }) => t.id === id)
    if (!visible) throw notFound('Template')
    const type = visible.t.type as DtType
    if (input.timingType && !dtTimingOk(type, input.timingType)) {
      throw badRequest(dtTimingError(type, input.timingType), { timingType: dtTimingError(type, input.timingType) })
    }
    const timingAfter = input.timingType === undefined ? visible.e.timingType : (input.timingType ?? (visible.t.timingType as DtTiming))
    if (input.sendingMode !== undefined && input.sendingMode !== null && !dtAutoOk(type, timingAfter)) {
      throw badRequest('This template can’t be sent automatically', { sendingMode: 'Auto needs a Customer template with a booking timing, a Photo selection one with a photo timing, or a Team one' })
    }
    const data = {
      ...(input.message !== undefined ? { message: input.message } : {}),
      ...(input.timingType !== undefined ? { timingType: input.timingType } : {}),
      ...(input.days !== undefined ? { days: input.days } : {}),
      ...(input.defaultTime !== undefined ? { defaultTime: input.defaultTime } : {}),
      ...(input.sendingMode !== undefined ? { sendingMode: input.sendingMode } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    }
    const o = await this.prisma.studioTemplateOverride.upsert({
      where: { studioId_defaultTemplateId: { studioId, defaultTemplateId: id } },
      update: data,
      create: { studioId, defaultTemplateId: id, ...data },
    })
    if ([o.message, o.timingType, o.days, o.defaultTime, o.sendingMode, o.active].every((v) => v === null)) {
      await this.prisma.studioTemplateOverride.delete({ where: { id: o.id } })
    }
    return this.studioOne(studioId, id)
  }

  /** "Reset to default": the studio's copy and changes are removed. */
  async reset(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.adminTemplate(id)
    await this.prisma.studioTemplateOverride.deleteMany({ where: { studioId, defaultTemplateId: id } })
    return this.studioOne(studioId, id)
  }

  /**
   * Assign team: the studio's Team templates that are on ("When the team is assigned"), with its own wording
   * and Auto/Manual. Auto is Manual while Wedmanage has auto-sending off. None while default templates are off.
   */
  async teamTemplates(studioId: string): Promise<{ id: string; name: string; message: string; sendingMode: DtSending }[]> {
    if (!config().DEFAULT_TEMPLATES_ENABLED) return []
    const s = await this.settings()
    return (await this.effectiveFor(studioId, 'TEAM'))
      .filter(({ e }) => e.active && e.timingType === DT_TEAM_TIMING)
      .map(({ t, e }) => ({ id: t.id, name: t.name, message: e.message, sendingMode: s.autoSendingEnabled ? e.sendingMode : 'MANUAL' }))
  }

  private async studioOne(studioId: string, id: string): Promise<StudioDefaultTemplateDto> {
    const found = (await this.effectiveFor(studioId)).find(({ t }) => t.id === id)
    if (!found) throw notFound('Template')
    return { ...found.e, id, name: found.t.name, adminMessage: found.t.message }
  }

  // ---------------------------------------------------------------- automatic reminders

  /** Right after a booking is saved (the studio's page calls it); the job does the same within a minute. */
  async syncBooking(studioId: string, bookingId: string, now = new Date()) {
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, studioId } })
    if (!b) throw notFound('Booking')
    return { created: await this.syncOne(b, await this.settings(), now) }
  }

  /**
   * A booking's reminders from the Active Customer templates: made once for a new booking (Auto and Manual
   * ones; an Auto one only while auto-sending is on); moved when its event date changes. Returns how many
   * were made.
   */
  async syncOne(b: Booking, s: DtSettings, now: Date): Promise<number> {
    const sync = await this.prisma.bookingAutoSync.findUnique({ where: { bookingId: b.id } })
    if (!sync) {
      if (b.deletedAt || b.createdAt < s.remindersSinceAt) return 0
      const made = (await this.createForBooking(b, s, now)).length
      await this.prisma.bookingAutoSync.upsert({ where: { bookingId: b.id }, update: {}, create: { bookingId: b.id, studioId: b.studioId, eventDate: b.eventDate } })
      return made
    }
    if (b.deletedAt || toIso(sync.eventDate) === toIso(b.eventDate)) return 0
    await this.moveAuto(b, sync.eventDate, s, now)
    await this.prisma.bookingAutoSync.update({ where: { bookingId: b.id }, data: { eventDate: b.eventDate, syncedAt: now } })
    // Unchanged from before: an Auto template whose time had passed may fit the new date (never a second one for the same template).
    return s.autoSendingEnabled ? (await this.createForBooking(b, s, now, { autoOnly: true })).length : 0
  }

  /**
   * One reminder per Active Customer template, each at its own timing against the booking's real dates:
   * Auto ones (source "auto", only while auto-sending is on, and, unless `backfill`, only for a booking
   * created after it was turned on) and Manual ones (source "template", Ready to send for a tap). A time
   * that has already passed is kept as Overdue at its true time, never sent on its own. A template that
   * already has a reminder on the booking (made by it, deleted by the studio, or picked by hand from the
   * studio's copy of the same default) is left alone.
   */
  async createForBooking(
    b: Booking,
    s: DtSettings,
    now: Date,
    opts: { backfill?: boolean; autoOnly?: boolean; templates?: { t: DefaultTemplate; e: DtEffective }[] } = {},
  ): Promise<{ id: string; overdue: boolean }[]> {
    const dates = { bookingDate: toIso(b.bookingDate), eventDate: toIso(b.eventDate) }
    const autoOk = s.autoSendingEnabled && (opts.backfill || b.createdAt >= s.autoSinceAt)
    const have = await this.prisma.reminder.findMany({
      where: { bookingId: b.id, OR: [{ defaultTemplateId: { not: null } }, { template: { defaultKey: { not: null } } }] },
      select: { defaultTemplateId: true, template: { select: { defaultKey: true } } },
    })
    const taken = new Set(have.flatMap((r) => [r.defaultTemplateId, r.template?.defaultKey ? `key:${r.template.defaultKey}` : null]).filter((v): v is string => Boolean(v)))
    const made: { id: string; overdue: boolean }[] = []
    for (const { t, e } of opts.templates ?? (await this.effectiveFor(b.studioId, 'CUSTOMER'))) {
      if (!e.active) continue
      const auto = e.sendingMode === 'AUTO'
      if ((auto && !autoOk) || (!auto && opts.autoOnly)) continue
      if (taken.has(t.id) || (t.seedKey && taken.has(`key:${t.seedKey}`))) continue
      const when = dtBookingReminderAt(e, dates, now)
      if (!when) continue
      const created = await this.prisma.reminder
        .create({
          data: {
            studioId: b.studioId,
            type: 'CUSTOMER',
            refId: b.id,
            bookingId: b.id,
            body: e.message,
            toName: b.customerName,
            phone: b.phone,
            status: when.overdue ? 'OVERDUE' : 'SCHEDULED',
            sendAt: when.at,
            nextAttemptAt: when.at,
            auto,
            source: auto ? 'auto' : 'template',
            defaultTemplateId: t.id,
          },
        })
        .catch((err) => {
          if (isUnique(err)) return null // already made (or deleted by the studio): never again
          throw err
        })
      if (created) made.push({ id: created.id, overdue: when.overdue })
    }
    return made
  }

  /**
   * One-time backfill (prisma/seed-production.ts): the missing reminders of every existing booking, for the
   * studio's currently Active Customer templates. Each booking is then tracked like a new one (its event date
   * is followed). Safe to run again: a template that already has a reminder on a booking is left alone.
   */
  async backfillBookings(now = new Date()): Promise<BookingBackfillReport> {
    const s = await this.settings()
    const report: BookingBackfillReport = { bookings: 0, created: 0, overdue: 0, ids: [], perBooking: [] }
    const templates = new Map<string, { t: DefaultTemplate; e: DtEffective }[]>()
    let cursor: string | undefined
    for (;;) {
      const rows = await this.prisma.booking.findMany({ where: { deletedAt: null }, orderBy: { id: 'asc' }, take: BACKFILL_BATCH, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) })
      if (!rows.length) break
      cursor = rows[rows.length - 1].id
      for (const b of rows) {
        let list = templates.get(b.studioId)
        if (!list) templates.set(b.studioId, (list = await this.effectiveFor(b.studioId, 'CUSTOMER')))
        const made = await this.createForBooking(b, s, now, { backfill: true, templates: list })
        await this.prisma.bookingAutoSync.upsert({ where: { bookingId: b.id }, update: {}, create: { bookingId: b.id, studioId: b.studioId, eventDate: b.eventDate } })
        const total = await this.prisma.reminder.count({ where: { bookingId: b.id, deletedAt: null, type: 'CUSTOMER' } })
        report.bookings++
        report.created += made.length
        report.overdue += made.filter((m) => m.overdue).length
        report.ids.push(...made.map((m) => m.id))
        if (made.length) report.perBooking.push({ bookingId: b.id, customerName: b.customerName, added: made.length, overdue: made.filter((m) => m.overdue).length, total })
      }
    }
    return report
  }

  // ---------------------------------------------------------------- Photo selection automatic reminders

  /**
   * Photo selection: automatic reminders from the Auto templates with a photo timing, for projects whose
   * photos were sent (or whose selection was submitted) after the template was added: "when the photos
   * are sent", "N days before the gallery closes" (made the day before it is due, so a changed closing
   * day is followed) and "after the customer submits" (the editing updates). One per project and
   * template, ever. Returns how many were made.
   */
  async syncSelections(s: DtSettings, now: Date): Promise<number> {
    if (!s.autoSendingEnabled) return 0
    const templates = await this.prisma.defaultTemplate.findMany({ where: { type: 'PHOTO_SELECTION' } })
    if (!templates.length) return 0
    // A studio can move a template onto a photo timing for itself.
    const moved = await this.prisma.studioTemplateOverride.findMany({ where: { defaultTemplateId: { in: templates.map((t) => t.id) }, timingType: { in: [...DT_SELECTION_TIMING_LIST] } }, select: { studioId: true, defaultTemplateId: true } })
    const studioEffective = new Map<string, Map<string, DtEffective>>()
    const effective = async (studioId: string, templateId: string) => {
      let m = studioEffective.get(studioId)
      if (!m) {
        m = new Map((await this.effectiveFor(studioId, 'PHOTO_SELECTION')).map(({ t, e }) => [t.id, e]))
        studioEffective.set(studioId, m)
      }
      return m.get(templateId) ?? null
    }
    let made = 0
    for (const t of templates) {
      const own = dtIsSelectionTiming(t.timingType as DtTiming)
      const movedStudios = moved.filter((o) => o.defaultTemplateId === t.id).map((o) => o.studioId)
      if (!own && !movedStudios.length) continue
      const since = new Date(Math.max(s.autoSinceAt.getTime(), t.createdAt.getTime()))
      const rows = await this.prisma.selection.findMany({
        where: {
          deletedAt: null,
          status: { in: ['SENT', 'IN_PROGRESS', 'SUBMITTED', 'DELIVERED'] },
          ...(own ? {} : { studioId: { in: movedStudios } }),
          OR: [{ sharedAt: { gte: since } }, { submittedAt: { gte: since } }, { deliveredAt: { gte: since } }],
          reminders: { none: { defaultTemplateId: t.id, source: 'auto' } },
        },
        select: { id: true, studioId: true, status: true, sharedAt: true, submittedAt: true, deliveredAt: true, deadline: true, event: { select: { client: { select: { name: true, phone: true } } } } },
        orderBy: { updatedAt: 'desc' },
        take: SELECTION_BATCH,
      })
      for (const sel of rows) {
        const phone = sel.event.client.phone
        if (!phone) continue
        const e = await effective(sel.studioId, t.id)
        if (!e || !e.active || e.sendingMode !== 'AUTO' || !dtIsSelectionTiming(e.timingType)) continue
        const done = sel.status === 'SUBMITTED' || sel.status === 'DELIVERED'
        // "After submission" needs a submitted selection, "After delivery" a delivered one; the others ("Before
        // selection", before the gallery closes) only while the customer has not submitted yet.
        const ready =
          e.timingType === 'AFTER_SUBMITTED'
            ? done && sel.submittedAt && sel.submittedAt >= since
            : e.timingType === 'AFTER_DELIVERED'
              ? sel.status === 'DELIVERED' && sel.deliveredAt && sel.deliveredAt >= since
              : !done && sel.sharedAt && sel.sharedAt >= since
        if (!ready) continue
        const at = dtSelectionSendAt(e, { sharedAt: sel.sharedAt, submittedAt: sel.submittedAt, deliveredAt: sel.deliveredAt, deadline: toIso(sel.deadline) }, now)
        if (!at || (e.timingType === 'BEFORE_DEADLINE' && at.getTime() > now.getTime() + DAY)) continue
        const ok = await this.prisma.reminder
          .create({
            data: {
              studioId: sel.studioId,
              type: 'PHOTO_SELECTION',
              refId: sel.id,
              selectionId: sel.id,
              body: e.message,
              ...(e.timingType === 'AFTER_SUBMITTED' || e.timingType === 'AFTER_DELIVERED' ? { vars: { phase: 'after' } } : {}),
              toName: sel.event.client.name,
              phone,
              sendAt: at,
              nextAttemptAt: at,
              source: 'auto',
              defaultTemplateId: t.id,
            },
          })
          .then(() => true)
          .catch((err) => {
            if (isUnique(err)) return false
            throw err
          })
        if (ok) made++
      }
    }
    return made
  }

  /**
   * Event date changed: unsent reminders made from templates (Auto and Manual) move with it. A time now in the
   * past is cancelled (an Overdue one stays Overdue at its new time); an Overdue one whose new time is ahead is
   * Scheduled again (Paused when it is an Auto one and auto-sending is off).
   */
  private async moveAuto(b: Booking, oldDate: Date, s: DtSettings, now: Date) {
    const shift = Math.round((b.eventDate.getTime() - oldDate.getTime()) / DAY) * DAY
    if (!shift) return
    const rows = await this.prisma.reminder.findMany({
      where: { bookingId: b.id, source: { in: ['auto', 'template'] }, status: { in: ['SCHEDULED', 'PAUSED', 'OVERDUE'] }, deletedAt: null },
      include: { defaultTemplate: { select: { timingType: true } } },
    })
    for (const r of rows) {
      if (r.defaultTemplate?.timingType === 'BOOKING_DAY') continue // not tied to the event date
      const at = new Date(r.sendAt.getTime() + shift)
      if (at.getTime() <= now.getTime()) {
        if (r.status === 'OVERDUE') await this.prisma.reminder.updateMany({ where: { id: r.id, status: 'OVERDUE' }, data: { sendAt: at, nextAttemptAt: at } })
        else await this.prisma.reminder.updateMany({ where: { id: r.id, status: r.status }, data: { status: 'CANCELLED', error: 'The new event date put its time in the past' } })
      } else if (r.status === 'OVERDUE') {
        const held = r.source === 'auto' && !s.autoSendingEnabled
        await this.prisma.reminder.updateMany({ where: { id: r.id, status: 'OVERDUE' }, data: { status: held ? 'PAUSED' : 'SCHEDULED', sendAt: at, nextAttemptAt: at, error: null } })
      } else {
        await this.prisma.reminder.updateMany({ where: { id: r.id, status: r.status }, data: { sendAt: at, ...(r.status === 'SCHEDULED' ? { nextAttemptAt: at } : {}) } })
      }
    }
  }
}
