import { Injectable } from '@nestjs/common'
import { Prisma, type Booking, type Reminder, type ReminderAudience, type ReminderTemplate } from '@prisma/client'
import {
  bookingDue,
  bookingPayStatus,
  DEFAULT_REMINDER_TEMPLATES,
  formatINR,
  isSelectionLocked,
  isTemplateSendable,
  missingValuesMessage,
  NO_CREDIT_ERROR,
  REMINDER_CREDIT_COST,
  reminderTemplateKey,
  toPaise,
  todayIST,
  type BookingDetailDto,
  type BookingDto,
  type BookingListQuery,
  type BookingOutput,
  type CustomerReminderOutput,
  type Paginated,
  type PhotoSelectionReminderContextDto,
  type ReminderDto,
  type ReminderListDto,
  type RemindersStatusDto,
  type ReminderTemplateDto,
  type ReminderUpdateOutput,
  type SelectionReminderOutput,
  type StaffDto,
  type StaffListQuery,
  type StaffReminderOutput,
} from '@weddyzone/shared'
import { randomUUID } from 'crypto'
import { reviseBookingInvoice } from '../billing/booking-invoice-versions'
import { badRequest, conflict, notFound } from '../common/errors'
import { toDate, toIso } from '../common/util'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'
import { SelectionsService } from '../selections/selections.service'
import { readVars, ReminderContextService, type ReminderContext, type ReminderVars } from './reminder-context'
import { ReminderSenderService } from './reminder-sender.service'

const DAY = 86_400_000
const OPEN: Reminder['status'][] = ['SCHEDULED', 'READY', 'OVERDUE']

interface When {
  sendNow: boolean
  date?: string
  time?: string
}

function templateDto(t: ReminderTemplate): ReminderTemplateDto {
  return {
    id: t.id,
    audience: t.audience,
    name: t.name,
    body: t.body,
    isDefault: t.defaultKey !== null,
    approvalStatus: t.approvalStatus,
    rejectionReason: t.rejectionReason,
    updatedAt: t.updatedAt.toISOString(),
  }
}

function bookingDto(b: Booking, advancePaise: number, scheduledReminders: number): BookingDto {
  return {
    id: b.id,
    bookingDate: toIso(b.bookingDate),
    customerName: b.customerName,
    phone: b.phone,
    eventName: b.eventName,
    eventDate: toIso(b.eventDate),
    endDate: b.endDate ? toIso(b.endDate) : null,
    location: b.location ?? null,
    orderPricePaise: b.orderPricePaise,
    paidPaise: b.paidPaise,
    advancePaise,
    duePaise: bookingDue(b.orderPricePaise, b.paidPaise),
    status: bookingPayStatus(b.orderPricePaise, b.paidPaise),
    scheduledReminders,
    createdAt: b.createdAt.toISOString(),
  }
}

/**
 * Reminders: templates, bookings (with payments), staff and the reminders themselves. Every query is
 * scoped to the logged-in studio: another studio's booking, staff member, template, project or reminder
 * is "not found" (404).
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly selections: SelectionsService,
    private readonly context: ReminderContextService,
    private readonly sender: ReminderSenderService,
  ) {}

  // ---------------------------------------------------------------- Templates

  /** Seeds the default templates the first time (the migration seeded studios that existed then). */
  async ensureDefaults(studioId: string) {
    const have = await this.prisma.reminderTemplate.count({ where: { studioId, defaultKey: { not: null } } })
    if (have >= DEFAULT_REMINDER_TEMPLATES.length) return
    for (const t of DEFAULT_REMINDER_TEMPLATES) {
      const exists = await this.prisma.reminderTemplate.findFirst({
        where: { studioId, OR: [{ defaultKey: t.key }, { audience: t.audience, nameKey: reminderTemplateKey(t.name) }] },
        select: { id: true },
      })
      if (exists) continue
      await this.prisma.reminderTemplate
        .create({ data: { studioId, audience: t.audience, name: t.name, nameKey: reminderTemplateKey(t.name), body: t.body, defaultKey: t.key } })
        .catch((e) => {
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e
        })
    }
  }

  async templates(studioId: string, audience?: ReminderAudience): Promise<ReminderTemplateDto[]> {
    await this.ensureDefaults(studioId)
    const rows = await this.prisma.reminderTemplate.findMany({ where: { studioId, ...(audience ? { audience } : {}) }, orderBy: [{ audience: 'asc' }, { createdAt: 'asc' }] })
    // Defaults first, then the studio's own in the order they were added.
    return rows.sort((a, b) => Number(b.defaultKey !== null) - Number(a.defaultKey !== null)).map(templateDto)
  }

  private async template(studioId: string, id: string) {
    const t = await this.prisma.reminderTemplate.findFirst({ where: { id, studioId } })
    if (!t) throw notFound('Template')
    return t
  }

  /**
   * New and edited templates are Ready: messages go out as written. (With the WhatsApp Business API
   * they will need the provider's approval: Pending → Approved / Rejected.)
   */
  private approvalOnSave() {
    return { approvalStatus: 'READY' as const, rejectionReason: null }
  }

  private duplicateName(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict('A template with this name already exists', { name: 'A template with this name already exists' })
    throw e
  }

  async createTemplate(studioId: string, input: { name: string; audience: ReminderAudience; body: string }) {
    await this.usage.assertWritable(studioId)
    await this.ensureDefaults(studioId)
    const t = await this.prisma.reminderTemplate
      .create({ data: { studioId, audience: input.audience, name: input.name, nameKey: reminderTemplateKey(input.name), body: input.body, ...this.approvalOnSave() } })
      .catch((e) => this.duplicateName(e))
    return templateDto(t)
  }

  async updateTemplate(studioId: string, id: string, input: { name: string; body: string }) {
    await this.usage.assertWritable(studioId)
    await this.template(studioId, id)
    const t = await this.prisma.reminderTemplate
      .update({ where: { id }, data: { name: input.name, nameKey: reminderTemplateKey(input.name), body: input.body, ...this.approvalOnSave() } })
      .catch((e) => this.duplicateName(e))
    return templateDto(t)
  }

  /** Defaults can't be deleted. Reminders already written from a template keep their message. */
  async deleteTemplate(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    const t = await this.template(studioId, id)
    if (t.defaultKey) throw conflict('Default templates can’t be deleted. You can edit them.')
    await this.prisma.reminderTemplate.delete({ where: { id } })
  }

  /** A template chosen on a reminder form: this studio's, for this audience, and sendable. */
  private async pickTemplate(studioId: string, id: string | undefined, audience: ReminderAudience) {
    if (!id) return null
    const t = await this.prisma.reminderTemplate.findFirst({ where: { id, studioId, audience } })
    if (!t) throw badRequest('Choose one of your templates', { templateId: 'Choose one of your templates' })
    if (!isTemplateSendable(t.approvalStatus)) throw badRequest('This template isn’t approved yet', { templateId: 'This template isn’t approved yet' })
    return t
  }

  // ---------------------------------------------------------------- Bookings

  private async booking(studioId: string, id: string) {
    const b = await this.prisma.booking.findFirst({ where: { id, studioId, deletedAt: null } })
    if (!b) throw notFound('Booking')
    return b
  }

  private async openCounts(studioId: string, field: 'bookingId' | 'staffId', ids: string[]) {
    if (!ids.length) return new Map<string, number>()
    const rows = await this.prisma.reminder.groupBy({
      by: [field],
      where: { studioId, [field]: { in: ids }, status: { in: OPEN }, deletedAt: null },
      _count: { _all: true },
    })
    return new Map(rows.map((r) => [r[field] as string, r._count._all]))
  }

  async bookings(studioId: string, q: BookingListQuery): Promise<Paginated<BookingDto>> {
    const digits = q.search?.replace(/\D/g, '') ?? ''
    const where: Prisma.BookingWhereInput = {
      studioId,
      deletedAt: null,
      ...(q.search
        ? { OR: [{ customerName: { contains: q.search, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ phone: { contains: digits.slice(-10) } }] : [])] }
        : {}),
      ...(q.status === 'UNPAID'
        ? { paidPaise: 0 }
        : q.status === 'PAID'
          ? { paidPaise: { gte: this.prisma.booking.fields.orderPricePaise } }
          : q.status === 'PARTLY_PAID'
            ? { AND: [{ paidPaise: { gt: 0 } }, { paidPaise: { lt: this.prisma.booking.fields.orderPricePaise } }] }
            : {}),
    }
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({ where, orderBy: [{ createdAt: 'desc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.booking.count({ where }),
    ])
    const ids = rows.map((b) => b.id)
    const [advances, counts] = await Promise.all([
      this.prisma.bookingPayment.findMany({ where: { bookingId: { in: ids }, isAdvance: true }, select: { bookingId: true, amountPaise: true } }),
      this.openCounts(studioId, 'bookingId', ids),
    ])
    const adv = new Map(advances.map((a) => [a.bookingId, a.amountPaise]))
    return { data: rows.map((b) => bookingDto(b, adv.get(b.id) ?? 0, counts.get(b.id) ?? 0)), meta: { page: q.page, limit: q.limit, total } }
  }

  /** Bookings for the staff reminder's Event picker: upcoming first, then the latest past ones. */
  async bookingOptions(studioId: string) {
    const today = toDate(todayIST())
    const [upcoming, past] = await Promise.all([
      this.prisma.booking.findMany({ where: { studioId, deletedAt: null, eventDate: { gte: today } }, orderBy: { eventDate: 'asc' }, take: 200 }),
      this.prisma.booking.findMany({ where: { studioId, deletedAt: null, eventDate: { lt: today } }, orderBy: { eventDate: 'desc' }, take: 50 }),
    ])
    return [...upcoming, ...past].map((b) => ({ id: b.id, customerName: b.customerName, eventName: b.eventName, eventDate: toIso(b.eventDate) }))
  }

  async bookingDetail(studioId: string, id: string): Promise<BookingDetailDto> {
    const b = await this.booking(studioId, id)
    const [payments, counts] = await Promise.all([
      this.prisma.bookingPayment.findMany({ where: { bookingId: id }, orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] }),
      this.openCounts(studioId, 'bookingId', [id]),
    ])
    const advance = payments.find((p) => p.isAdvance)?.amountPaise ?? 0
    return {
      ...bookingDto(b, advance, counts.get(id) ?? 0),
      payments: payments.map((p) => ({ id: p.id, amountPaise: p.amountPaise, paidOn: toIso(p.paidOn), isAdvance: p.isAdvance, createdAt: p.createdAt.toISOString() })),
    }
  }

  async createBooking(studioId: string, userId: string, input: BookingOutput) {
    await this.usage.assertWritable(studioId)
    const today = todayIST()
    const advance = toPaise(input.advance)
    const id = await this.prisma.$transaction(async (tx) => {
      const b = await tx.booking.create({
        data: {
          studioId,
          customerName: input.customerName,
          phone: input.phone,
          eventName: input.eventName,
          eventDate: toDate(input.eventDate),
          endDate: input.endDate ? toDate(input.endDate) : null,
          location: input.location ?? null,
          orderPricePaise: toPaise(input.orderPrice),
          paidPaise: advance,
          bookingDate: toDate(today),
          createdById: userId,
        },
      })
      if (advance > 0) await tx.bookingPayment.create({ data: { studioId, bookingId: b.id, amountPaise: advance, paidOn: toDate(today), isAdvance: true, createdById: userId } })
      return b.id
    })
    return this.bookingDetail(studioId, id)
  }

  async updateBooking(studioId: string, userId: string, id: string, input: BookingOutput) {
    await this.usage.assertWritable(studioId)
    const b = await this.booking(studioId, id)
    const order = toPaise(input.orderPrice)
    const advance = toPaise(input.advance)
    const newInvoice = await this.prisma.$transaction(async (tx) => {
      // Locked, so two saves at once can't make two new invoice versions.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`
      const old = await tx.booking.findUniqueOrThrow({ where: { id }, select: { orderPricePaise: true, paidPaise: true } })
      const payments = await tx.bookingPayment.findMany({ where: { bookingId: id } })
      const adv = payments.find((p) => p.isAdvance)
      const others = payments.filter((p) => !p.isAdvance).reduce((s, p) => s + p.amountPaise, 0)
      const paid = others + advance
      if (paid > order) {
        throw badRequest(`Payments (${formatINR(paid)}) would be more than the order price`, {
          [advance > 0 && others <= order ? 'advance' : 'orderPrice']:
            others > order ? `The order price can't be less than the ${formatINR(others)} already paid` : `Advance can be at most ${formatINR(order - others)}`,
        })
      }
      if (adv && advance > 0) await tx.bookingPayment.update({ where: { id: adv.id }, data: { amountPaise: advance } })
      else if (adv) await tx.bookingPayment.delete({ where: { id: adv.id } })
      else if (advance > 0) await tx.bookingPayment.create({ data: { studioId, bookingId: id, amountPaise: advance, paidOn: b.bookingDate, isAdvance: true, createdById: userId } })
      await tx.booking.update({
        where: { id },
        data: {
          customerName: input.customerName,
          phone: input.phone,
          eventName: input.eventName,
          eventDate: toDate(input.eventDate),
          endDate: input.endDate ? toDate(input.endDate) : null,
          location: input.location ?? null,
          orderPricePaise: order,
          paidPaise: paid,
        },
      })
      // Scheduled reminders go to the booking's number.
      await tx.reminder.updateMany({ where: { bookingId: id, status: { in: OPEN }, deletedAt: null }, data: { phone: input.phone, toName: input.customerName } })
      // A new invoice version only when the price or the advance changed; the earlier invoice is not touched.
      if (order === old.orderPricePaise && advance === (adv?.amountPaise ?? 0)) return null
      return reviseBookingInvoice(tx, studioId, id, { orderPaise: old.orderPricePaise, paidPaise: old.paidPaise }, { orderPaise: order, paidPaise: paid })
    })
    return { ...(await this.bookingDetail(studioId, id)), newInvoice }
  }

  async recordPayment(studioId: string, userId: string, id: string, input: { amount: number; paidOn: string }) {
    await this.usage.assertWritable(studioId)
    const amount = toPaise(input.amount)
    await this.prisma.$transaction(async (tx) => {
      // Row lock so two payments at once can't overpay.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`
      const b = await tx.booking.findFirst({ where: { id, studioId, deletedAt: null } })
      if (!b) throw notFound('Booking')
      const due = bookingDue(b.orderPricePaise, b.paidPaise)
      if (due === 0) throw badRequest('Nothing is due on this booking', { amount: 'Nothing is due on this booking' })
      if (amount > due) throw badRequest(`The payment can be at most the due ${formatINR(due)}`, { amount: `At most ${formatINR(due)} (the due)` })
      await tx.bookingPayment.create({ data: { studioId, bookingId: id, amountPaise: amount, paidOn: toDate(input.paidOn), createdById: userId } })
      await tx.booking.update({ where: { id }, data: { paidPaise: { increment: amount } } })
    })
    return this.bookingDetail(studioId, id)
  }

  /** Soft delete; its scheduled reminders are cancelled. */
  async deleteBooking(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.booking(studioId, id)
    await this.prisma.$transaction([
      this.prisma.booking.update({ where: { id }, data: { deletedAt: new Date() } }),
      this.prisma.reminder.updateMany({ where: { bookingId: id, status: { in: OPEN } }, data: { status: 'CANCELLED', error: 'Booking was deleted' } }),
    ])
  }

  // ---------------------------------------------------------------- Staff

  private async staffMember(studioId: string, id: string) {
    const s = await this.prisma.staff.findFirst({ where: { id, studioId, deletedAt: null } })
    if (!s) throw notFound('Staff member')
    return s
  }

  async staffList(studioId: string, q: StaffListQuery): Promise<Paginated<StaffDto>> {
    const digits = q.search?.replace(/\D/g, '') ?? ''
    const where: Prisma.StaffWhereInput = {
      studioId,
      deletedAt: null,
      ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ phone: { contains: digits.slice(-10) } }] : [])] } : {}),
    }
    const [rows, total] = await Promise.all([
      this.prisma.staff.findMany({ where, orderBy: [{ name: 'asc' }, { createdAt: 'asc' }], skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.staff.count({ where }),
    ])
    const ids = rows.map((s) => s.id)
    const today = toDate(todayIST())
    const [duties, counts] = await Promise.all([
      this.prisma.reminder.findMany({
        where: { studioId, staffId: { in: ids }, deletedAt: null, status: { notIn: ['CANCELLED', 'FAILED'] }, eventBooking: { deletedAt: null, eventDate: { gte: today } } },
        select: { staffId: true, eventBooking: { select: { id: true, eventName: true, eventDate: true } } },
      }),
      this.openCounts(studioId, 'staffId', ids),
    ])
    const next = new Map<string, { bookingId: string; eventName: string; eventDate: string }>()
    for (const d of duties) {
      const e = d.eventBooking!
      const cur = next.get(d.staffId!)
      if (!cur || toIso(e.eventDate) < cur.eventDate) next.set(d.staffId!, { bookingId: e.id, eventName: e.eventName, eventDate: toIso(e.eventDate) })
    }
    return {
      data: rows.map((s) => ({
        id: s.id,
        name: s.name,
        phone: s.phone,
        role: s.role,
        dayRatePaise: s.dayRatePaise,
        upcomingDuty: next.get(s.id) ?? null,
        scheduledReminders: counts.get(s.id) ?? 0,
        createdAt: s.createdAt.toISOString(),
      })),
      meta: { page: q.page, limit: q.limit, total },
    }
  }

  async createStaff(studioId: string, input: { name: string; phone: string; role: StaffDto['role']; dayRate: number | null }) {
    await this.usage.assertWritable(studioId)
    const s = await this.prisma.staff.create({
      data: { studioId, name: input.name, phone: input.phone, role: input.role, dayRatePaise: input.dayRate === null ? null : toPaise(input.dayRate) },
    })
    return this.staffRow(studioId, s.id)
  }

  private async staffRow(studioId: string, id: string): Promise<StaffDto> {
    const s = await this.staffMember(studioId, id)
    return { id: s.id, name: s.name, phone: s.phone, role: s.role, dayRatePaise: s.dayRatePaise, upcomingDuty: null, scheduledReminders: 0, createdAt: s.createdAt.toISOString() }
  }

  async updateStaff(studioId: string, id: string, input: { name: string; phone: string; role: StaffDto['role']; dayRate: number | null }) {
    await this.usage.assertWritable(studioId)
    await this.staffMember(studioId, id)
    await this.prisma.$transaction([
      this.prisma.staff.update({ where: { id }, data: { name: input.name, phone: input.phone, role: input.role, dayRatePaise: input.dayRate === null ? null : toPaise(input.dayRate) } }),
      this.prisma.reminder.updateMany({ where: { staffId: id, status: { in: OPEN }, deletedAt: null }, data: { phone: input.phone, toName: input.name } }),
    ])
    return this.staffRow(studioId, id)
  }

  async deleteStaff(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.staffMember(studioId, id)
    await this.prisma.$transaction([
      this.prisma.staff.update({ where: { id }, data: { deletedAt: new Date() } }),
      this.prisma.reminder.updateMany({ where: { staffId: id, status: { in: OPEN } }, data: { status: 'CANCELLED', error: 'Staff member was deleted' } }),
    ])
  }

  // ---------------------------------------------------------------- Reminders

  private reminderDto(r: Reminder, ctx: ReminderContext): ReminderDto {
    const vars = readVars(r.vars)
    const message = r.renderedMessage ?? this.context.render(r.body, r.type, ctx).text
    return {
      id: r.id,
      type: r.type,
      templateId: r.templateId,
      body: r.body,
      message,
      toName: r.toName,
      phone: r.phone,
      duePaise: r.type === 'CUSTOMER' ? (vars.duePaise ?? ctx.duePaise) : null,
      event: r.type === 'STAFF' ? ctx.event : null,
      venue: vars.venue ?? null,
      reportTime: vars.reportTime ?? null,
      sendAt: r.sendAt.toISOString(),
      status: r.status,
      error: r.error,
      attempts: r.attempts,
      sentAt: r.sentAt?.toISOString() ?? null,
      auto: r.auto || r.source === 'auto',
      mode: r.source === 'auto' ? 'AUTOMATIC' : r.source === 'template' ? 'MANUAL' : null,
      createdAt: r.createdAt.toISOString(),
    }
  }

  private async list(studioId: string, where: Prisma.ReminderWhereInput, base: ReminderContext): Promise<ReminderDto[]> {
    const rows = await this.prisma.reminder.findMany({ where: { studioId, deletedAt: null, ...where }, orderBy: [{ sendAt: 'asc' }, { createdAt: 'asc' }] })
    const studio = base.values.studio
    const out: ReminderDto[] = []
    for (const r of rows) out.push(this.reminderDto(r, r.type === 'STAFF' || r.vars ? await this.context.load(r, studio) : base))
    return out
  }

  /** When a reminder goes: now, or the date and time (India) on the form, which must be in the future. */
  private sendAt(w: When, now = new Date()) {
    if (w.sendNow) return now
    const at = new Date(`${w.date}T${w.time}:00+05:30`)
    if (Number.isNaN(at.getTime())) throw badRequest('Enter a valid date and time', { date: 'Enter a valid date and time' })
    if (at.getTime() <= now.getTime()) throw badRequest('Choose a time in the future, or Send now', { time: 'Choose a time in the future, or Send now' })
    return at
  }

  /** Blocks saving when the message uses a value that's empty (and says which). */
  private assertRenderable(body: string, type: ReminderAudience, ctx: ReminderContext) {
    const { missing } = this.context.render(body, type, ctx)
    if (missing.length) throw badRequest(missingValuesMessage(missing), { body: missingValuesMessage(missing) })
  }

  private assertPhone(phone: string) {
    if (!phone) throw badRequest('Add the customer’s WhatsApp number', { phone: 'Add the customer’s WhatsApp number' })
  }

  /** "Send now" goes straight through the scheduler (Ready to send, or sent with the Business API). */
  private async afterCreate(ids: string[], sendNow: boolean) {
    if (sendNow) for (const id of ids) await this.sender.process(id)
  }

  // Customer (booking) reminders.

  async bookingReminders(studioId: string, bookingId: string): Promise<ReminderListDto> {
    const b = await this.booking(studioId, bookingId)
    const ctx = await this.context.load({ studioId, type: 'CUSTOMER', bookingId: b.id, staffId: null, selectionId: null, eventBookingId: null, body: '', vars: null })
    return { reminders: await this.list(studioId, { type: 'CUSTOMER', bookingId }, ctx), values: ctx.values }
  }

  async createBookingReminder(studioId: string, userId: string, bookingId: string, input: CustomerReminderOutput) {
    await this.usage.assertWritable(studioId)
    const b = await this.booking(studioId, bookingId)
    const template = await this.pickTemplate(studioId, input.templateId, 'CUSTOMER')
    const vars = this.customerVars(b, input.due)
    const sendAt = this.sendAt(input)
    const ctx = await this.context.load({ studioId, type: 'CUSTOMER', bookingId, staffId: null, selectionId: null, eventBookingId: null, body: input.body, vars: vars as Prisma.JsonObject })
    this.assertRenderable(input.body, 'CUSTOMER', ctx)
    const r = await this.prisma.reminder.create({
      data: {
        studioId,
        type: 'CUSTOMER',
        refId: bookingId,
        bookingId,
        templateId: template?.id ?? null,
        body: input.body,
        vars: vars as Prisma.JsonObject,
        toName: b.customerName,
        phone: b.phone,
        sendAt,
        nextAttemptAt: sendAt,
        createdById: userId,
      },
    })
    await this.afterCreate([r.id], input.sendNow)
    return this.one(studioId, r.id)
  }

  /** A Due typed on the form is kept only when it differs from the booking's (else {due} stays live). */
  private customerVars(b: Booking, due: number | undefined): ReminderVars {
    if (due === undefined) return {}
    const paise = toPaise(due)
    return paise === bookingDue(b.orderPricePaise, b.paidPaise) ? {} : { duePaise: paise }
  }

  // Staff reminders.

  async staffReminders(studioId: string, staffId: string): Promise<ReminderListDto> {
    const s = await this.staffMember(studioId, staffId)
    const ctx = await this.context.load({ studioId, type: 'STAFF', bookingId: null, staffId: s.id, selectionId: null, eventBookingId: null, body: '', vars: null })
    return { reminders: await this.list(studioId, { type: 'STAFF', staffId }, ctx), values: ctx.values }
  }

  async createStaffReminders(studioId: string, userId: string, staffId: string, input: StaffReminderOutput) {
    await this.usage.assertWritable(studioId)
    await this.staffMember(studioId, staffId)
    const template = await this.pickTemplate(studioId, input.templateId, 'STAFF')
    if (input.bookingId) await this.booking(studioId, input.bookingId)
    const ids = [staffId, ...input.alsoStaffIds.filter((id) => id !== staffId)]
    const people = await this.prisma.staff.findMany({ where: { id: { in: ids }, studioId, deletedAt: null } })
    if (people.length !== new Set(ids).size) throw notFound('Staff member')
    const vars: ReminderVars = { ...(input.venue ? { venue: input.venue } : {}), ...(input.reportTime ? { reportTime: input.reportTime } : {}) }
    const sendAt = this.sendAt(input)
    const studio = await this.context.studioName(studioId)
    for (const p of people) {
      const ctx = await this.context.load({ studioId, type: 'STAFF', bookingId: null, staffId: p.id, selectionId: null, eventBookingId: input.bookingId ?? null, body: input.body, vars: vars as Prisma.JsonObject }, studio)
      this.assertRenderable(input.body, 'STAFF', ctx)
    }
    const created = await this.prisma.$transaction(
      ids.map((id) => {
        const p = people.find((x) => x.id === id)!
        return this.prisma.reminder.create({
          data: {
            studioId,
            type: 'STAFF',
            refId: p.id,
            staffId: p.id,
            eventBookingId: input.bookingId ?? null,
            templateId: template?.id ?? null,
            body: input.body,
            vars: vars as Prisma.JsonObject,
            toName: p.name,
            phone: p.phone,
            sendAt,
            nextAttemptAt: sendAt,
            createdById: userId,
          },
        })
      }),
    )
    await this.afterCreate(
      created.map((r) => r.id),
      input.sendNow,
    )
    return Promise.all(created.map((r) => this.one(studioId, r.id)))
  }

  // Photo Selection reminders.

  private async selectionFor(studioId: string, selectionId: string) {
    return this.selections.dto(studioId, selectionId) // 404 for another studio's (or a deleted) project
  }

  private static wasSent(s: { sharedAt?: string | null; status: string }) {
    return Boolean(s.sharedAt) || ['SENT', 'IN_PROGRESS', 'SUBMITTED', 'DELIVERED'].includes(s.status)
  }

  async selectionReminders(studioId: string, selectionId: string): Promise<PhotoSelectionReminderContextDto> {
    const s = await this.selectionFor(studioId, selectionId)
    const ctx = await this.context.load({ studioId, type: 'PHOTO_SELECTION', bookingId: null, staffId: null, selectionId, eventBookingId: null, body: '', vars: null })
    return {
      selection: { id: s.id, customerName: s.client.name, phone: s.client.phone || null, event: s.event.title, sent: RemindersService.wasSent(s), done: isSelectionLocked(s.status) },
      reminders: await this.list(studioId, { type: 'PHOTO_SELECTION', selectionId }, ctx),
      values: ctx.values,
    }
  }

  async createSelectionReminders(studioId: string, userId: string, selectionId: string, input: SelectionReminderOutput) {
    await this.usage.assertWritable(studioId)
    const s = await this.selectionFor(studioId, selectionId)
    if (!RemindersService.wasSent(s)) throw conflict('Send the photos first')
    // After the customer submits, what goes is an update about the editing (it is sent only while the selection stays submitted).
    const after = isSelectionLocked(s.status)
    const template = await this.pickTemplate(studioId, input.templateId, 'PHOTO_SELECTION')
    // The project's number; one typed here is kept on the reminder only.
    const phone = s.client.phone || input.phone || ''
    this.assertPhone(phone)
    const ctx = await this.context.load({ studioId, type: 'PHOTO_SELECTION', bookingId: null, staffId: null, selectionId, eventBookingId: null, body: input.body, vars: null })
    this.assertRenderable(input.body, 'PHOTO_SELECTION', ctx)
    const first = this.sendAt(input)
    const times = input.repeat ? input.repeat.times : 1
    const every = input.repeat ? input.repeat.everyDays * DAY : 0
    const group = input.repeat ? randomUUID() : null
    const created = await this.prisma.$transaction(
      Array.from({ length: times }, (_, i) => {
        const at = new Date(first.getTime() + i * every)
        return this.prisma.reminder.create({
          data: {
            studioId,
            type: 'PHOTO_SELECTION',
            refId: selectionId,
            selectionId,
            templateId: template?.id ?? null,
            body: input.body,
            toName: s.client.name,
            phone,
            sendAt: at,
            nextAttemptAt: at,
            repeatGroupId: group,
            createdById: userId,
            ...(after ? { vars: { phase: 'after' } } : {}),
          },
        })
      }),
    )
    await this.afterCreate([created[0].id], input.sendNow)
    return Promise.all(created.map((r) => this.one(studioId, r.id)))
  }

  // Any reminder.

  private async reminder(studioId: string, id: string) {
    const r = await this.prisma.reminder.findFirst({ where: { id, studioId, deletedAt: null } })
    if (!r) throw notFound('Reminder')
    return r
  }

  async one(studioId: string, id: string): Promise<ReminderDto> {
    const r = await this.reminder(studioId, id)
    return this.reminderDto(r, await this.context.load(r))
  }

  /** Edit: only while Scheduled (or Overdue: a new time makes it Scheduled again). */
  async updateReminder(studioId: string, id: string, input: ReminderUpdateOutput) {
    await this.usage.assertWritable(studioId)
    const r = await this.reminder(studioId, id)
    if (r.status !== 'SCHEDULED' && r.status !== 'OVERDUE') throw conflict('Only a scheduled reminder can be edited')
    let vars = readVars(r.vars)
    let eventBookingId = r.eventBookingId
    if (r.type === 'CUSTOMER') vars = this.customerVars(await this.booking(studioId, r.bookingId!), input.due)
    if (r.type === 'STAFF') {
      if (input.bookingId) await this.booking(studioId, input.bookingId)
      eventBookingId = input.bookingId ?? null
      vars = { ...(input.venue ? { venue: input.venue } : {}), ...(input.reportTime ? { reportTime: input.reportTime } : {}) }
    }
    const sendAt = this.sendAt(input)
    const ctx = await this.context.load({ ...r, body: input.body, vars: vars as Prisma.JsonObject, eventBookingId })
    if (ctx.cancel) throw conflict(`This reminder can't be sent: ${ctx.cancel}`)
    this.assertRenderable(input.body, r.type, ctx)
    // Only if it is still Scheduled or Overdue (the scheduler may have just picked it up).
    const done = await this.prisma.reminder.updateMany({
      where: { id, studioId, status: r.status },
      data: { body: input.body, vars: vars as Prisma.JsonObject, eventBookingId, status: 'SCHEDULED', sendAt, nextAttemptAt: sendAt, attempts: 0, error: null },
    })
    if (done.count === 0) throw conflict('Only a scheduled reminder can be edited')
    await this.afterCreate([id], input.sendNow)
    return this.one(studioId, id)
  }

  /** Delete: only while Scheduled or Overdue (soft delete). */
  async deleteReminder(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.reminder(studioId, id)
    const done = await this.prisma.reminder.updateMany({ where: { id, studioId, status: { in: ['SCHEDULED', 'OVERDUE'] }, deletedAt: null }, data: { deletedAt: new Date(), status: 'CANCELLED', error: 'Deleted' } })
    if (done.count === 0) throw conflict('Only a scheduled reminder can be deleted')
  }

  async sendManually(studioId: string, userId: string, id: string) {
    await this.usage.assertWritable(studioId)
    const sent = await this.sender.sendManually(studioId, userId, id)
    return { ...sent, reminder: await this.one(studioId, id) }
  }

  async status(studioId: string): Promise<RemindersStatusDto> {
    const [studio, noCredit, ready] = await Promise.all([
      this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { creditBalance: true, selectionAutoReminderDays: true, reminderDefaultTime: true } }),
      this.prisma.reminder.count({ where: { studioId, status: 'FAILED', error: NO_CREDIT_ERROR, deletedAt: null, updatedAt: { gte: new Date(Date.now() - 30 * DAY) } } }),
      this.prisma.reminder.count({ where: { studioId, status: 'READY', deletedAt: null } }),
    ])
    return {
      creditBalance: studio.creditBalance,
      autoSend: this.sender.autoSendAvailable(),
      noCreditFailures: noCredit,
      ready,
      selectionAutoReminderDays: studio.selectionAutoReminderDays,
      reminderDefaultTime: studio.reminderDefaultTime,
    }
  }

  /** Only the settings sent are changed. */
  async updateSettings(studioId: string, input: { selectionAutoReminderDays?: number | null; reminderDefaultTime?: string | null }) {
    await this.usage.assertWritable(studioId)
    await this.prisma.studio.update({
      where: { id: studioId },
      data: {
        ...(input.selectionAutoReminderDays !== undefined ? { selectionAutoReminderDays: input.selectionAutoReminderDays } : {}),
        ...(input.reminderDefaultTime !== undefined ? { reminderDefaultTime: input.reminderDefaultTime } : {}),
      },
    })
    return this.status(studioId)
  }

  /** Credits needed for one reminder (for the forms). */
  readonly creditCost = REMINDER_CREDIT_COST
}
