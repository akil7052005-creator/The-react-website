import { HttpStatus, Injectable, type CanActivate } from '@nestjs/common'
import { Prisma, type Quotation, type QuotationItem, type QuotationResponse } from '@prisma/client'
import {
  ERROR_CODES,
  quotationDiscountLabel,
  quotationFinalPaise,
  storedDiscountValue,
  toPaise,
  type Paginated,
  type PublicQuotationDto,
  type QuotationContactDto,
  type QuotationDefaultsDto,
  type QuotationDiscountType,
  type QuotationDto,
  type QuotationOutput,
  type QuotationResponseDto,
  type QuotationResponseListQuery,
  type QuotationResponseOutput,
  type QuotationResponseStatus,
  type QuotationSubmitResultDto,
  type QuotationSuggestionDto,
} from '@weddyzone/shared'
import { AppError, badRequest, conflict, notFound } from '../common/errors'
import { paginate, randomToken, skipTake, toDate, toIso } from '../common/util'
import { config } from '../config'
import { NotificationsService } from '../core/notifications.service'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

/** 404 while QUOTATIONS_ENABLED is off: the app is exactly as before. */
export function assertQuotationsOn() {
  if (!config().QUOTATIONS_ENABLED) throw notFound('Page')
}

/** Checks the flag before anything else on these routes (body validation included), so off is always a 404. */
@Injectable()
export class QuotationsOnGuard implements CanActivate {
  canActivate() {
    assertQuotationsOn()
    return true
  }
}

const HOUR = 3_600_000
/** Public submissions: per IP and per phone (per studio), in the last hour. */
export const QUOTATION_PER_IP_HOUR = 10
export const QUOTATION_PER_PHONE_HOUR = 3
const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/
const SERVICE = 'service'
const DELIVERABLE = 'deliverable'

type WithItems = Quotation & { items: QuotationItem[] }
type ResponseWithQuotation = QuotationResponse & { quotation: Quotation & { items: QuotationItem[] } }

const byPosition = (a: QuotationItem, b: QuotationItem) => a.position - b.position
const rows = (items: QuotationItem[], kind: string) => items.filter((i) => i.kind === kind).sort(byPosition)
const labels = (v: Prisma.JsonValue) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const digits = (s: string) => s.replace(/\D/g, '')

function contactOf(q: Quotation): QuotationContactDto {
  return { name: q.contactName, role: q.contactRole, phone: q.contactPhone, email: q.contactEmail, website: q.contactWebsite }
}

function quotationDto(q: WithItems, responseCount: number): QuotationDto {
  const discountType = q.discountType as QuotationDiscountType
  return {
    id: q.id,
    title: q.title,
    pricePaise: q.pricePaise,
    offerText: q.offerText,
    discountType,
    discountValue: q.discountValue,
    finalPricePaise: quotationFinalPaise(q.pricePaise, discountType, q.discountValue),
    contact: contactOf(q),
    token: q.token,
    active: q.active,
    services: rows(q.items, SERVICE).map((i) => ({ id: i.id, label: i.label })),
    items: rows(q.items, DELIVERABLE).map((i) => ({ id: i.id, label: i.label })),
    responseCount,
    createdAt: q.createdAt.toISOString(),
    updatedAt: q.updatedAt.toISOString(),
  }
}

function responseDto(r: ResponseWithQuotation): QuotationResponseDto {
  return {
    id: r.id,
    quotationId: r.quotationId,
    quotationTitle: r.quotation.title,
    name: r.name,
    phone: r.phone,
    event: r.event,
    eventDate: toIso(r.eventDate),
    endDate: toIso(r.endDate),
    location: r.location,
    services: labels(r.chosenServices),
    items: rows(r.quotation.items, DELIVERABLE).map((i) => i.label),
    finalPricePaise: r.finalPricePaise,
    status: r.status as QuotationResponseStatus,
    bookingId: r.bookingId,
    createdAt: r.createdAt.toISOString(),
  }
}

/** The quotation's columns from the form (money in paise). */
function columns(input: QuotationOutput) {
  return {
    title: input.title,
    pricePaise: toPaise(input.price),
    offerText: input.offerText ?? null,
    discountType: input.discountType,
    discountValue: storedDiscountValue(input),
    contactName: input.contactName ?? null,
    contactRole: input.contactRole ?? null,
    contactPhone: input.contactPhone ?? null,
    contactEmail: input.contactEmail ?? null,
    contactWebsite: input.contactWebsite ?? null,
    active: input.active,
  }
}

@Injectable()
export class QuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly usage: UsageService,
  ) {}

  // ---------------------------------------------------------------- studio: quotations

  /** Create quotation: the studio name and contact from Settings → Studio details (and the owner). */
  async defaults(studioId: string): Promise<QuotationDefaultsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true, phone: true, email: true, website: true } })
    const owner = await this.prisma.user.findFirst({ where: { studioId, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, select: { name: true, phone: true, email: true } })
    return {
      studioName: s.name,
      contact: {
        name: owner?.name ?? null,
        role: owner ? 'Owner' : null,
        phone: s.phone ?? owner?.phone ?? null,
        email: s.email ?? owner?.email ?? null,
        website: s.website ?? null,
      },
    }
  }

  private async counts(ids: string[]) {
    if (!ids.length) return new Map<string, number>()
    const g = await this.prisma.quotationResponse.groupBy({ by: ['quotationId'], where: { quotationId: { in: ids }, deletedAt: null }, _count: { _all: true } })
    return new Map(g.map((x) => [x.quotationId, x._count._all]))
  }

  async list(studioId: string): Promise<QuotationDto[]> {
    const qs = await this.prisma.quotation.findMany({ where: { studioId, deletedAt: null }, include: { items: true }, orderBy: { createdAt: 'desc' } })
    const counts = await this.counts(qs.map((q) => q.id))
    return qs.map((q) => quotationDto(q, counts.get(q.id) ?? 0))
  }

  private async quotation(studioId: string, id: string) {
    const q = await this.prisma.quotation.findFirst({ where: { id, studioId, deletedAt: null }, include: { items: true } })
    if (!q) throw notFound('Quotation')
    return q
  }

  async one(studioId: string, id: string): Promise<QuotationDto> {
    const q = await this.quotation(studioId, id)
    return quotationDto(q, (await this.counts([id])).get(id) ?? 0)
  }

  async create(studioId: string, input: QuotationOutput): Promise<QuotationDto> {
    await this.usage.assertWritable(studioId)
    const q = await this.prisma.quotation.create({
      data: {
        studioId,
        ...columns(input),
        token: randomToken(18),
        items: {
          create: [
            ...input.services.map((s, position) => ({ kind: SERVICE, label: s.label, position })),
            ...input.items.map((s, position) => ({ kind: DELIVERABLE, label: s.label, position })),
          ],
        },
      },
      include: { items: true },
    })
    return quotationDto(q, 0)
  }

  /** Rows keep their ids (so earlier responses still point at them); removed rows go, new ones are added. */
  async update(studioId: string, id: string, input: QuotationOutput): Promise<QuotationDto> {
    await this.usage.assertWritable(studioId)
    const q = await this.quotation(studioId, id)
    await this.prisma.$transaction(async (tx) => {
      await tx.quotation.update({ where: { id }, data: columns(input) })
      const keep = new Set<string>()
      for (const [kind, list] of [
        [SERVICE, input.services],
        [DELIVERABLE, input.items],
      ] as const) {
        const own = new Set(q.items.filter((i) => i.kind === kind).map((i) => i.id))
        for (const [position, r] of list.entries()) {
          if (r.id && own.has(r.id) && !keep.has(r.id)) {
            keep.add(r.id)
            await tx.quotationItem.update({ where: { id: r.id }, data: { label: r.label, position } })
          } else {
            const c = await tx.quotationItem.create({ data: { quotationId: id, kind, label: r.label, position } })
            keep.add(c.id)
          }
        }
      }
      await tx.quotationItem.deleteMany({ where: { quotationId: id, id: { notIn: [...keep] } } })
    })
    return this.one(studioId, id)
  }

  async setActive(studioId: string, id: string, active: boolean): Promise<QuotationDto> {
    await this.quotation(studioId, id)
    await this.prisma.quotation.update({ where: { id }, data: { active } })
    return this.one(studioId, id)
  }

  /** A copy with a new link (the copy's responses start at zero). */
  async duplicate(studioId: string, id: string): Promise<QuotationDto> {
    await this.usage.assertWritable(studioId)
    const q = await this.quotation(studioId, id)
    const { id: _id, token: _t, createdAt: _c, updatedAt: _u, deletedAt: _d, items, ...rest } = q
    const title = `${rest.title} (copy)`.slice(0, 120)
    const copy = await this.prisma.quotation.create({
      data: { ...rest, title, token: randomToken(18), items: { create: items.map((i) => ({ kind: i.kind, label: i.label, position: i.position })) } },
      include: { items: true },
    })
    return quotationDto(copy, 0)
  }

  /** Its link stops working; its responses stay in the Responses tab. */
  async remove(studioId: string, id: string) {
    await this.quotation(studioId, id)
    await this.prisma.quotation.update({ where: { id }, data: { deletedAt: new Date(), active: false } })
  }

  // ---------------------------------------------------------------- studio: responses

  private responseWhere(studioId: string, q: Partial<QuotationResponseListQuery>): Prisma.QuotationResponseWhereInput {
    const where: Prisma.QuotationResponseWhereInput = { studioId, deletedAt: null }
    if (q.status) where.status = q.status
    if (q.quotationId) where.quotationId = q.quotationId
    if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+05:30`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 24 * HOUR) } : {}) }
    if (q.q) {
      const d = digits(q.q)
      where.OR = [{ name: { contains: q.q, mode: 'insensitive' } }, ...(d.length >= 2 ? [{ phone: { contains: d } }] : [])]
    }
    return where
  }

  async responses(studioId: string, q: QuotationResponseListQuery): Promise<Paginated<QuotationResponseDto>> {
    const where = this.responseWhere(studioId, q)
    const [list, total] = await Promise.all([
      this.prisma.quotationResponse.findMany({ where, include: { quotation: { include: { items: true } } }, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.quotationResponse.count({ where }),
    ])
    return paginate(list.map(responseDto), total, q)
  }

  private async response(studioId: string, id: string) {
    const r = await this.prisma.quotationResponse.findFirst({ where: { id, studioId, deletedAt: null }, include: { quotation: { include: { items: true } } } })
    if (!r) throw notFound('Response')
    return r
  }

  async responseOne(studioId: string, id: string): Promise<QuotationResponseDto> {
    return responseDto(await this.response(studioId, id))
  }

  /** New ↔ Contacted. Booked is set only by linking a booking. */
  async setStatus(studioId: string, id: string, status: 'NEW' | 'CONTACTED'): Promise<QuotationResponseDto> {
    const r = await this.response(studioId, id)
    if (r.status === 'BOOKED') throw conflict('This response is already booked')
    await this.prisma.quotationResponse.update({ where: { id }, data: { status } })
    return this.responseOne(studioId, id)
  }

  async removeResponse(studioId: string, id: string) {
    await this.response(studioId, id)
    await this.prisma.quotationResponse.update({ where: { id }, data: { deletedAt: new Date() } })
  }

  /** Add booking's suggestions: this studio's responses (not Booked) whose name or phone matches. */
  async search(studioId: string, q: string): Promise<QuotationSuggestionDto[]> {
    const text = q.trim()
    if (text.length < 2) return []
    const d = digits(text)
    const list = await this.prisma.quotationResponse.findMany({
      where: { studioId, deletedAt: null, status: { not: 'BOOKED' }, OR: [{ name: { contains: text, mode: 'insensitive' } }, ...(d.length >= 2 ? [{ phone: { contains: d } }] : [])] },
      orderBy: { createdAt: 'desc' },
      take: 8,
    })
    return list.map((r) => ({ id: r.id, name: r.name, phone: r.phone, event: r.event, eventDate: toIso(r.eventDate), location: r.location, finalPricePaise: r.finalPricePaise }))
  }

  /** After Add booking saved a booking filled from this response: link the two and mark it Booked. */
  async link(studioId: string, id: string, bookingId: string): Promise<QuotationResponseDto> {
    const r = await this.response(studioId, id)
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, studioId, deletedAt: null }, select: { id: true } })
    if (!b) throw notFound('Booking')
    if (r.bookingId && r.bookingId !== bookingId) throw conflict('This response is already linked to another booking')
    await this.prisma.$transaction([
      this.prisma.booking.update({ where: { id: bookingId }, data: { quotationResponseId: id } }),
      this.prisma.quotationResponse.update({ where: { id }, data: { status: 'BOOKED', bookingId } }),
    ])
    return this.responseOne(studioId, id)
  }

  // ---------------------------------------------------------------- public link

  private async byToken(token: string) {
    if (!TOKEN_RE.test(token)) throw notFound('Quotation')
    const q = await this.prisma.quotation.findFirst({
      where: { token, deletedAt: null, studio: { removedAt: null } },
      include: { items: true, studio: { select: { name: true } } },
    })
    if (!q) throw notFound('Quotation')
    return q
  }

  async publicPage(token: string): Promise<PublicQuotationDto> {
    const q = await this.byToken(token)
    if (!q.active) return { available: false, studioName: q.studio.name }
    const discountType = q.discountType as QuotationDiscountType
    return {
      available: true,
      studioName: q.studio.name,
      title: q.title,
      offerText: q.offerText,
      discountLabel: quotationDiscountLabel(discountType, q.discountValue),
      pricePaise: q.pricePaise,
      finalPricePaise: quotationFinalPaise(q.pricePaise, discountType, q.discountValue),
      services: rows(q.items, SERVICE).map((i) => ({ id: i.id, label: i.label })),
      items: rows(q.items, DELIVERABLE).map((i) => i.label),
      contact: contactOf(q),
    }
  }

  async submit(token: string, input: QuotationResponseOutput, ip: string): Promise<QuotationSubmitResultDto> {
    const q = await this.byToken(token)
    if (!q.active) throw conflict('This quotation is no longer available')
    const services = rows(q.items, SERVICE)
    const chosen = services.filter((s) => input.serviceIds.includes(s.id))
    if (chosen.length !== new Set(input.serviceIds).size) throw badRequest('Choose from the services listed', { serviceIds: 'Choose from the services listed' })

    const since = new Date(Date.now() - HOUR)
    const [fromIp, fromPhone] = await Promise.all([
      this.prisma.quotationResponse.count({ where: { submitIp: ip, createdAt: { gte: since } } }),
      this.prisma.quotationResponse.count({ where: { studioId: q.studioId, phone: input.phone, createdAt: { gte: since } } }),
    ])
    if (fromIp >= QUOTATION_PER_IP_HOUR || fromPhone >= QUOTATION_PER_PHONE_HOUR) {
      throw new AppError(HttpStatus.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMITED, 'Too many requests from here. Please try again in a while.')
    }

    await this.prisma.quotationResponse.create({
      data: {
        studioId: q.studioId,
        quotationId: q.id,
        name: input.name,
        phone: input.phone,
        event: input.event,
        eventDate: toDate(input.eventDate),
        endDate: input.endDate ? toDate(input.endDate) : null,
        location: input.location,
        chosenServiceIds: chosen.map((s) => s.id),
        chosenServices: chosen.map((s) => s.label),
        finalPricePaise: quotationFinalPaise(q.pricePaise, q.discountType as QuotationDiscountType, q.discountValue),
        submitIp: ip,
      },
    })
    // Settings → Notifications: part of "Leads and support".
    await this.notifications.notify(q.studioId, {
      type: 'LEAD_RECEIVED',
      title: 'New quotation response',
      body: `from ${input.name} (${input.event})`,
      link: '/booking-quotation/quotation?tab=responses',
      icon: 'file-earmark-text',
    })
    return { ok: true, message: `Thank you! ${q.studio.name} will contact you soon.` }
  }
}
