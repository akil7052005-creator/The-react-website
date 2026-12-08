import { Injectable, Logger } from '@nestjs/common'
import { Prisma, type BookingTeamMember, type BookingTeamMessage } from '@prisma/client'
import {
  ERROR_CODES,
  memberCategoryName,
  NO_CREDIT_ERROR,
  planTeamMessages,
  REMINDER_CREDIT_COST,
  renderTeamMessage,
  STUDIO_CAPTAIN_CATEGORY,
  TEAM_DEFAULT_CATEGORIES,
  TEAM_DEFAULT_MESSAGES,
  TEAM_MESSAGE_KINDS,
  TEAM_MEMBERS_MAX,
  teamCategoryKey,
  teamMessageValues,
  teamRowsFromQuotation,
  todayIST,
  type BookingTeamDto,
  type TeamCategoryDto,
  type TeamDutyDto,
  type TeamMemberDto,
  type TeamMemberPerson,
  type TeamMessageDto,
  type TeamMessageKind,
  type TeamOutput,
  type TeamSaveResultDto,
  type TeamTemplateDto,
} from '@weddyzone/shared'
import { AppError, badRequest, conflict, notFound } from '../common/errors'
import { toDate, toIso } from '../common/util'
import { config } from '../config'
import { LedgerService } from '../core/ledger.service'
import { waLink } from '../core/messaging.service'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'
import { SharedCategoriesService } from '../shared-categories/shared-categories.service'

const DEFAULTS_KEY = 'team_message_defaults'
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

/** 404 while ASSIGN_TEAM_ENABLED is off: the app is exactly as before. */
export function assertAssignTeamOn() {
  if (!config().ASSIGN_TEAM_ENABLED) throw notFound('Page')
}

function memberDto(m: BookingTeamMember): TeamMemberDto {
  return { id: m.id, role: m.role as 'CAPTAIN' | 'MEMBER', categoryId: m.categoryId, category: m.categoryName, staffId: m.staffId, name: m.name, phone: m.phone }
}

function messageDto(m: BookingTeamMessage): TeamMessageDto {
  return {
    id: m.id,
    kind: m.kind as TeamMessageKind,
    toName: m.toName,
    phone: m.phone,
    message: m.body,
    status: m.status === 'SENDING' ? 'READY' : (m.status as TeamMessageDto['status']),
    error: m.error,
    sentAt: m.sentAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  }
}

/** Staff role for someone added to the Staff list from a team (existing staff are never changed). */
const staffRole = (category: string | null) => (category === null || category === STUDIO_CAPTAIN_CATEGORY ? 'PHOTOGRAPHER' : /video/i.test(category) ? 'VIDEOGRAPHER' : /photo/i.test(category) ? 'PHOTOGRAPHER' : 'OTHER')

/**
 * Assign team: a booking's Captain and members, their categories, and the on-the-spot WhatsApp messages
 * about them. Messages are "Ready to send" at once; the studio taps Send on WhatsApp, which charges
 * 1 WhatsApp credit and logs the message exactly like a reminder (same ledger, same message log).
 * No scheduled reminders are made. Everything is scoped to the logged-in studio.
 */
@Injectable()
export class AssignTeamService {
  private readonly log = new Logger('AssignTeam')

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly ledger: LedgerService,
    private readonly shared: SharedCategoriesService,
  ) {}

  // ---------------------------------------------------------------- categories

  async categories(studioId: string): Promise<TeamCategoryDto[]> {
    const have = await this.prisma.teamCategory.count({ where: { studioId, isDefault: true } })
    if (have < TEAM_DEFAULT_CATEGORIES.length) {
      await this.prisma.teamCategory.createMany({
        data: TEAM_DEFAULT_CATEGORIES.map((name) => ({ studioId, name, nameKey: teamCategoryKey(name), isDefault: true })),
        skipDuplicates: true,
      })
    }
    const rows = await this.prisma.teamCategory.findMany({ where: { studioId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] })
    return rows.map((c) => ({ id: c.id, name: c.name, isDefault: c.isDefault }))
  }

  async addCategory(studioId: string, name: string): Promise<TeamCategoryDto> {
    await this.usage.assertWritable(studioId)
    await this.categories(studioId)
    const c = await this.prisma.teamCategory.create({ data: { studioId, name, nameKey: teamCategoryKey(name) } }).catch((e) => {
      if (isUnique(e)) throw conflict('This category already exists', { name: 'This category already exists' })
      throw e
    })
    return { id: c.id, name: c.name, isDefault: false }
  }

  // ---------------------------------------------------------------- templates

  /** The wording used for each message: the studio's own, else Wedmanage's (admin), else the built-in one. */
  private async platformDefaults(): Promise<Record<TeamMessageKind, string>> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: DEFAULTS_KEY } })
    const v = (row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? row.value : {}) as Partial<Record<TeamMessageKind, string>>
    return { CUSTOMER: v.CUSTOMER ?? TEAM_DEFAULT_MESSAGES.CUSTOMER, CAPTAIN: v.CAPTAIN ?? TEAM_DEFAULT_MESSAGES.CAPTAIN, MEMBER: v.MEMBER ?? TEAM_DEFAULT_MESSAGES.MEMBER }
  }

  async templates(studioId: string): Promise<TeamTemplateDto[]> {
    const [defaults, own] = await Promise.all([this.platformDefaults(), this.prisma.teamMessageTemplate.findMany({ where: { studioId } })])
    const byKind = new Map(own.map((t) => [t.kind, t.body]))
    return TEAM_MESSAGE_KINDS.map((kind) => ({ kind, body: byKind.get(kind) ?? defaults[kind], edited: byKind.has(kind), defaultBody: defaults[kind] }))
  }

  async saveTemplate(studioId: string, kind: TeamMessageKind, body: string) {
    await this.usage.assertWritable(studioId)
    await this.prisma.teamMessageTemplate.upsert({ where: { studioId_kind: { studioId, kind } }, update: { body }, create: { studioId, kind, body } })
    return this.templates(studioId)
  }

  async resetTemplate(studioId: string, kind: TeamMessageKind) {
    await this.usage.assertWritable(studioId)
    await this.prisma.teamMessageTemplate.deleteMany({ where: { studioId, kind } })
    return this.templates(studioId)
  }

  /** Admin → Reminder templates → Team: the Wedmanage wording studios get (unless they have their own). */
  async adminTemplates() {
    const defaults = await this.platformDefaults()
    return TEAM_MESSAGE_KINDS.map((kind) => ({ kind, body: defaults[kind], builtIn: TEAM_DEFAULT_MESSAGES[kind] }))
  }

  async adminSaveTemplate(kind: TeamMessageKind, body: string, userId: string) {
    const cur = await this.platformDefaults()
    const value = { ...cur, [kind]: body }
    await this.prisma.platformSetting.upsert({ where: { key: DEFAULTS_KEY }, update: { value, updatedById: userId }, create: { key: DEFAULTS_KEY, value, updatedById: userId } })
    return this.adminTemplates()
  }

  // ---------------------------------------------------------------- teams

  private async booking(studioId: string, id: string) {
    const b = await this.prisma.booking.findFirst({ where: { id, studioId, deletedAt: null } })
    if (!b) throw notFound('Booking')
    return b
  }

  private async liveTeam(studioId: string, bookingId: string) {
    return this.prisma.bookingTeam.findFirst({
      where: { studioId, bookingId, deletedAt: null, booking: { deletedAt: null } },
      include: { members: { orderBy: { position: 'asc' } }, messages: { orderBy: { createdAt: 'asc' } } },
    })
  }

  private teamDto(t: NonNullable<Awaited<ReturnType<AssignTeamService['liveTeam']>>>): BookingTeamDto {
    const captain = t.members.find((m) => m.role === 'CAPTAIN')!
    return {
      bookingId: t.bookingId,
      captain: memberDto(captain),
      members: t.members.filter((m) => m.role === 'MEMBER').map(memberDto),
      updatedAt: t.updatedAt.toISOString(),
      messages: t.messages.map(messageDto),
    }
  }

  async team(studioId: string, bookingId: string): Promise<BookingTeamDto> {
    await this.booking(studioId, bookingId)
    const t = await this.liveTeam(studioId, bookingId)
    if (!t) throw notFound('Team')
    return this.teamDto(t)
  }

  /** Bookings (of those asked about) that have a team, for the table's Team column. */
  async assignments(studioId: string, bookingIds: string[]): Promise<string[]> {
    await this.sweepDeleted(studioId)
    if (!bookingIds.length) return []
    const rows = await this.prisma.bookingTeam.findMany({ where: { studioId, bookingId: { in: bookingIds }, deletedAt: null }, select: { bookingId: true } })
    return rows.map((r) => r.bookingId)
  }

  /** A deleted booking's team is removed with it (soft delete); its unsent messages are cancelled. */
  private async sweepDeleted(studioId: string) {
    const gone = await this.prisma.bookingTeam.findMany({ where: { studioId, deletedAt: null, booking: { deletedAt: { not: null } } }, select: { id: true } })
    if (!gone.length) return
    const ids = gone.map((g) => g.id)
    await this.prisma.$transaction([
      this.prisma.bookingTeamMessage.updateMany({ where: { bookingTeamId: { in: ids }, status: 'READY' }, data: { status: 'CANCELLED', error: 'Booking was deleted' } }),
      this.prisma.bookingTeam.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } }),
    ])
  }

  /**
   * The member rows a new team starts with: one per unit of each service in the booking's linked quotation.
   * Shared categories only; no linked quotation = no rows. A service typed into the quotation that has no
   * category yet gets one first, with its suggested role ("TV" → "TV operator"), so no row is left blank.
   */
  async suggestion(studioId: string, bookingId: string): Promise<{ categoryId: string }[]> {
    await this.booking(studioId, bookingId)
    if (!config().SHARED_CATEGORIES_ENABLED) return []
    const quotation = await this.prisma.customerQuotation.findFirst({
      where: { studioId, bookingId, deletedAt: null },
      orderBy: { updatedAt: 'desc' },
      select: { items: { where: { kind: 'description' }, orderBy: { position: 'asc' }, select: { label: true, quantity: true } } },
    })
    if (!quotation) return []
    await this.shared.ensureServices(studioId, quotation.items.map((i) => i.label))
    return teamRowsFromQuotation(quotation.items, await this.shared.list(studioId), TEAM_MEMBERS_MAX)
  }

  /**
   * Assign (create) or Update a booking's team. People typed in can be added to the Staff list (existing
   * staff are never changed). With Notify on, the messages for whoever needs one are made Ready to send.
   */
  async save(studioId: string, bookingId: string, input: TeamOutput, mode: 'create' | 'update'): Promise<TeamSaveResultDto> {
    await this.usage.assertWritable(studioId)
    const b = await this.booking(studioId, bookingId)
    const existing = await this.liveTeam(studioId, bookingId)
    if (mode === 'create' && existing) throw conflict('This booking already has a team. Open it to change it.')
    if (mode === 'update' && !existing) throw notFound('Team')

    // SHARED_CATEGORIES_ENABLED: the studio's shared list of roles (Captain included, for a second captain). Someone who is
    // already in this team with the same category keeps the name saved with it, even if the category was renamed or
    // deleted since: a saved team never changes by itself. Off: Assign team's own list, as before.
    const sharedOn = config().SHARED_CATEGORIES_ENABLED
    const cats = new Map((await (sharedOn ? this.shared.list(studioId) : this.categories(studioId))).map((c) => [c.id, c.name]))
    const before = new Map<string, BookingTeamMember>(sharedOn && existing ? existing.members.filter((m) => m.role === 'MEMBER').map((m) => [m.phone, m]) : [])
    const catName = (m: { categoryId: string; phone: string }) => {
      const prev = before.get(m.phone)
      const kept = prev && prev.categoryId === m.categoryId && prev.categoryName ? new Map([[m.categoryId, prev.categoryName]]) : undefined
      return memberCategoryName(m.categoryId, cats, kept)
    }
    input.members.forEach((m, i) => {
      if (catName(m) === undefined) throw badRequest('Choose one of your categories', { [`members.${i}.categoryId`]: 'Choose one of your categories' })
    })
    const people = [{ ...input.captain, category: null as string | null, categoryId: null as string | null }, ...input.members.map((m) => ({ ...m, category: catName(m)! }))]
    const askedStaff = people.map((p) => p.staffId).filter((x): x is string => Boolean(x))
    const okStaff = new Set((await this.prisma.staff.findMany({ where: { studioId, id: { in: askedStaff }, deletedAt: null }, select: { id: true } })).map((s) => s.id))
    if (askedStaff.some((id) => !okStaff.has(id))) throw badRequest('Choose someone from your Staff list')

    // Someone typed in is linked to the staff member with the same number (who is never changed); with
    // "Save to Staff list" a new one is added.
    for (const p of people) {
      if (p.staffId) continue
      const same = await this.prisma.staff.findFirst({ where: { studioId, phone: p.phone, deletedAt: null }, select: { id: true } })
      if (same) p.staffId = same.id
      else if (p.saveToStaff) p.staffId = (await this.prisma.staff.create({ data: { studioId, name: p.name, phone: p.phone, role: staffRole(p.category) } })).id
    }

    const prevPlan = existing
      ? {
          captain: existing.members.find((m) => m.role === 'CAPTAIN')!,
          members: existing.members.filter((m) => m.role === 'MEMBER').map((m) => ({ name: m.name, phone: m.phone, category: m.categoryName ?? '' })),
        }
      : null
    const nextMembers: TeamMemberPerson[] = input.members.map((m) => ({ name: m.name, phone: m.phone, category: catName(m)! }))
    const next = { captain: { name: input.captain.name, phone: input.captain.phone }, members: nextMembers }

    const team = await this.prisma.$transaction(async (tx) => {
      const t = existing
        ? await tx.bookingTeam.update({ where: { id: existing.id }, data: { updatedAt: new Date() } })
        : await tx.bookingTeam.create({ data: { studioId, bookingId } })
      await tx.bookingTeamMember.deleteMany({ where: { bookingTeamId: t.id } })
      await tx.bookingTeamMember.createMany({
        data: people.map((p, i) => ({
          bookingTeamId: t.id,
          role: i === 0 ? 'CAPTAIN' : 'MEMBER',
          categoryId: p.categoryId,
          categoryName: p.category,
          staffId: p.staffId ?? null,
          name: p.name,
          phone: p.phone,
          position: i,
        })),
      })
      // Unsent messages to people no longer in the team are cancelled.
      const phones = people.map((p) => p.phone)
      await tx.bookingTeamMessage.updateMany({ where: { bookingTeamId: t.id, status: 'READY', kind: { in: ['CAPTAIN', 'MEMBER'] }, phone: { notIn: phones } }, data: { status: 'CANCELLED', error: 'No longer in the team' } })
      // The Captain gets the Captain's message only, so an unsent member message to that number goes.
      await tx.bookingTeamMessage.updateMany({ where: { bookingTeamId: t.id, status: 'READY', kind: 'MEMBER', phone: input.captain.phone }, data: { status: 'CANCELLED', error: 'Now the Captain' } })
      return t
    })

    const made: BookingTeamMessage[] = []
    if (input.notify) {
      const plan = planTeamMessages(prevPlan, next, sharedOn)
      const [studio, words] = await Promise.all([this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true } }), this.templates(studioId)])
      const body = (k: TeamMessageKind) => words.find((w) => w.kind === k)!.body
      const values = teamMessageValues({ customerName: b.customerName, customerPhone: b.phone, event: b.eventName, eventDate: toIso(b.eventDate), studio: studio.name, captain: next.captain, members: nextMembers, numbered: sharedOn })
      const out: { kind: TeamMessageKind; toName: string; phone: string; text: string }[] = []
      if (plan.customer) out.push({ kind: 'CUSTOMER', toName: b.customerName, phone: b.phone, text: renderTeamMessage('CUSTOMER', body('CUSTOMER'), values.customer) })
      if (plan.captain) out.push({ kind: 'CAPTAIN', toName: next.captain.name, phone: next.captain.phone, text: renderTeamMessage('CAPTAIN', body('CAPTAIN'), values.captain) })
      for (const m of nextMembers.filter((x) => plan.memberPhones.includes(x.phone))) out.push({ kind: 'MEMBER', toName: m.name, phone: m.phone, text: renderTeamMessage('MEMBER', body('MEMBER'), values.member(m)) })
      for (const o of out) {
        // A newer message to the same person replaces an unsent older one.
        await this.prisma.bookingTeamMessage.updateMany({ where: { bookingTeamId: team.id, status: 'READY', kind: o.kind, phone: o.phone }, data: { status: 'CANCELLED', error: 'Replaced by a newer message' } })
        if (o.kind === 'CUSTOMER') await this.prisma.bookingTeamMessage.updateMany({ where: { bookingTeamId: team.id, status: 'READY', kind: 'CUSTOMER' }, data: { status: 'CANCELLED', error: 'Replaced by a newer message' } })
        made.push(await this.prisma.bookingTeamMessage.create({ data: { studioId, bookingTeamId: team.id, kind: o.kind, toName: o.toName, phone: o.phone, body: o.text } }))
      }
    }
    const { creditBalance } = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { creditBalance: true } })
    this.log.log(`Team ${mode === 'create' ? 'assigned' : 'updated'} for booking ${bookingId}: ${made.length} messages ready`)
    return {
      team: await this.team(studioId, bookingId),
      newMessages: made.map(messageDto),
      creditBalance,
      notEnoughCredit: made.length > 0 && creditBalance < made.length * REMINDER_CREDIT_COST,
    }
  }

  // ---------------------------------------------------------------- sending

  /**
   * "Send on WhatsApp" for a Ready team message: charges 1 WhatsApp credit and logs the message (the same
   * ledger and message log as reminders), then returns the text and number to open in the studio's WhatsApp.
   */
  async send(studioId: string, userId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.sweepDeleted(studioId)
    const m = await this.prisma.bookingTeamMessage.findFirst({ where: { id, studioId } })
    if (!m) throw notFound('Message')
    const locked = await this.prisma.bookingTeamMessage.updateMany({ where: { id, studioId, status: 'READY' }, data: { status: 'SENDING' } })
    if (locked.count === 0) throw conflict(m.status === 'SENT' ? 'This message was already sent.' : 'This message can’t be sent any more.')
    try {
      await this.prisma.$transaction(async (tx) => {
        const log = await tx.whatsAppMessage.create({
          data: {
            studioId,
            templateKey: m.kind === 'CUSTOMER' ? 'CUSTOMER_REMINDER' : 'STAFF_REMINDER',
            toName: m.toName,
            toPhone: m.phone,
            body: m.body,
            link: waLink(m.phone, m.body),
            credits: REMINDER_CREDIT_COST,
            status: 'SENT',
            refType: 'team_message',
            refId: m.id,
          },
        })
        // Throws INSUFFICIENT_CREDITS (rolling all of this back) when the balance is too low.
        await this.ledger.applyCredits(tx, studioId, -REMINDER_CREDIT_COST, 'MESSAGE', { type: 'message', id: log.id })
        await tx.bookingTeamMessage.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), sentById: userId, messageId: log.id, error: null } })
      })
    } catch (e) {
      const noCredit = e instanceof AppError && e.code === ERROR_CODES.INSUFFICIENT_CREDITS
      await this.prisma.bookingTeamMessage.update({ where: { id }, data: { status: 'READY', ...(noCredit ? { error: NO_CREDIT_ERROR } : {}) } })
      throw e
    }
    const sent = await this.prisma.bookingTeamMessage.findUniqueOrThrow({ where: { id } })
    return { text: m.body, phone: m.phone, message: messageDto(sent) }
  }

  // ---------------------------------------------------------------- Staff page

  /** Each staff member's next upcoming team duty (for the Staff list's "Upcoming duty"). */
  async duties(studioId: string, staffIds: string[]): Promise<TeamDutyDto[]> {
    if (!staffIds.length) return []
    const rows = await this.prisma.bookingTeamMember.findMany({
      where: { staffId: { in: staffIds }, team: { studioId, deletedAt: null, booking: { deletedAt: null, eventDate: { gte: toDate(todayIST()) } } } },
      select: { staffId: true, team: { select: { booking: { select: { id: true, eventName: true, eventDate: true } } } } },
    })
    const next = new Map<string, TeamDutyDto>()
    for (const r of rows) {
      const b = r.team.booking
      const d = { staffId: r.staffId!, bookingId: b.id, eventName: b.eventName, eventDate: toIso(b.eventDate) }
      const cur = next.get(d.staffId)
      if (!cur || d.eventDate < cur.eventDate) next.set(d.staffId, d)
    }
    return [...next.values()]
  }
}
