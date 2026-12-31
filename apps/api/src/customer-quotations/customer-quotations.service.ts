import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { Injectable, Logger, type CanActivate } from '@nestjs/common'
import { Prisma, type CustomerQuotation, type CustomerQuotationEvent, type CustomerQuotationItem } from '@prisma/client'
import {
  CQ_DEFAULT_BRAND,
  CQ_FORMATS_MAX,
  cleanCqText,
  cqDateRange,
  cqFinalPaise,
  cqFormatOf,
  cqIconFor,
  cqIsDefaultFormat,
  cqNumber,
  cqOfferActive,
  cqRupees,
  cqStoredDiscount,
  cqTotalBox,
  QUOTE_DESIGN,
  studioInitials,
  toPaise,
  todayIST,
  type CqBrandingDto,
  type CqContactDto,
  type CqDefaultsDto,
  type CqExtraEventDto,
  type CqFormatBody,
  type CqFormatConfig,
  type CqFormatDto,
  type CqIcon,
  type CqListQuery,
  type CqOffer,
  type CqRenderData,
  type CqRenderEvent,
  type CqRenderInfoDto,
  type CqStatus,
  type CqSuggestionDto,
  type CqSuggestQuery,
  type CqVersionDto,
  type CustomerQuotationDetailDto,
  type CustomerQuotationDto,
  type CustomerQuotationOutput,
  type Paginated,
  type QuotationDiscountType,
} from '@weddyzone/shared'
import type { Readable } from 'node:stream'
import { badRequest, conflict, notFound } from '../common/errors'
import { paginate, skipTake, toDate, toIso } from '../common/util'
import { config } from '../config'
import { UsageService } from '../core/usage.service'
import { StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { SharedCategoriesService } from '../shared-categories/shared-categories.service'
import sharp from 'sharp'
import { jpegToPdf } from './quote-pdf'

/** 404 while CUSTOMER_QUOTATIONS_ENABLED is off: the app is exactly as before. */
export function assertCqOn() {
  if (!config().CUSTOMER_QUOTATIONS_ENABLED) throw notFound('Page')
}

/** Checks the flag before anything else on these routes (body validation included). */
@Injectable()
export class CqOnGuard implements CanActivate {
  canActivate() {
    assertCqOn()
    return true
  }
}

const DESC = 'description'
const DELIVERABLE = 'deliverable'
const HOUR = 3_600_000
/** Signed file links last this long. */
export const CQ_FILE_LINK_SECONDS = 15 * 60
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
/** The hash of what a version's image shows (kept in its snapshot). */
const snapHash = (s: Prisma.JsonValue) => String((s as { shownHash?: string } | null)?.shownHash ?? '')

type WithItems = CustomerQuotation & { items: CustomerQuotationItem[]; events: CustomerQuotationEvent[] }
/** What the quotation fetches always include: its rows and the extra events in order. */
const WITH_ROWS = { items: true, events: { orderBy: { position: 'asc' } } } satisfies Prisma.CustomerQuotationInclude

const byPos = (a: CustomerQuotationItem, b: CustomerQuotationItem) => a.position - b.position
/** The rows of one kind: of the first event (`eventId` null, the default) or of an extra event. */
const rows = (items: CustomerQuotationItem[], kind: string, eventId: string | null = null) => items.filter((i) => i.kind === kind && i.eventId === eventId).sort(byPos)

/** A description as stored or as the form sends it; `notes` are the short points under it. */
interface DescRow {
  label: string
  quantity: number | null
  icon: string | null
  notes?: string[]
}

/** An extra event as the form sends it (dates as text) or as stored (dates as Date): what the image needs. */
interface ExtraEventData {
  event: string
  eventDate: Date
  endDate: Date | null
  location: string
  descriptions: DescRow[]
}
const toEventData = (e: CustomerQuotationEvent, items: CustomerQuotationItem[]): ExtraEventData => ({
  event: e.event,
  eventDate: e.eventDate,
  endDate: e.endDate,
  location: e.location,
  descriptions: rows(items, DESC, e.id),
})
const phoneLabel = (p: string) => {
  const d = p.replace(/^\+91/, '')
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : p
}

function offerOf(q: CustomerQuotation): CqOffer {
  return { offerText: q.offerText, discountType: q.discountType as QuotationDiscountType, discountValue: q.discountValue, offerValidTill: toIso(q.offerValidTill) }
}

/** What the studio typed, without the image's look: changes here need a new version. */
function sourceHash(q: WithItems, today: string) {
  const o = offerOf(q)
  const body = {
    c: [q.customerName, q.phone, q.event, toIso(q.eventDate), toIso(q.endDate), q.location, q.title, q.pricePaise],
    o: { ...o, active: cqOfferActive(o, today) },
    k: [q.contactName, q.contactRole, q.contactPhone, q.contactEmail, q.contactWebsite],
    // Notes only when there are some, so a description without notes keeps the hash it always had.
    d: rows(q.items, DESC).map((i) => [i.label, i.quantity, i.icon, ...(i.notes.length ? [i.notes] : [])]),
    i: rows(q.items, DELIVERABLE).map((i) => i.label),
    // Only when used, so a quotation with none keeps the hash it always had.
    ...(q.events.length ? { e: q.events.map((e) => [e.event, toIso(e.eventDate), toIso(e.endDate), e.location, rows(q.items, DESC, e.id).map((i) => [i.label, i.quantity, i.icon, ...(i.notes.length ? [i.notes] : [])])]) } : {}),
    ...(q.formatId ? { f: q.formatId } : {}),
  }
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

/** The quotation's columns from the form (money in paise). */
function columns(input: CustomerQuotationOutput) {
  return {
    customerName: input.customerName,
    phone: input.phone,
    event: input.event,
    eventDate: toDate(input.eventDate),
    endDate: input.endDate ? toDate(input.endDate) : null,
    location: input.location,
    title: input.title,
    pricePaise: toPaise(input.price),
    offerText: input.offerText ?? null,
    discountType: input.discountType,
    discountValue: cqStoredDiscount(input),
    offerValidTill: input.offerValidTill ? toDate(input.offerValidTill) : null,
    contactName: input.contactName ?? null,
    contactRole: input.contactRole ?? null,
    contactPhone: input.contactPhone ?? null,
    contactEmail: input.contactEmail ?? null,
    contactWebsite: input.contactWebsite ?? null,
    formatId: input.formatId ?? null,
  }
}

// ---------------------------------------------------------------- signed file links

const signKey = () => createHmac('sha256', config().JWT_ACCESS_SECRET).update('customer-quotation-files').digest()

export function signCqFile(key: string, type: 'image/jpeg' | 'application/pdf', name: string, seconds = CQ_FILE_LINK_SECONDS) {
  const body = Buffer.from(JSON.stringify({ k: key, t: type, n: name, e: Date.now() + seconds * 1000 })).toString('base64url')
  const sig = createHmac('sha256', signKey()).update(body).digest('base64url')
  return `/api/v1/public/cq-files/${body}.${sig}`
}

export function readCqFileToken(token: string): { key: string; type: string; name: string } | null {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const want = createHmac('sha256', signKey()).update(body).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()) as { k: string; t: string; n: string; e: number }
    if (typeof p.e !== 'number' || p.e < Date.now() || !p.k?.startsWith('quotes/')) return null
    return { key: p.k, type: p.t, name: p.n }
  } catch {
    return null
  }
}

@Injectable()
export class CustomerQuotationsService {
  private readonly log = new Logger('CustomerQuotations')

  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly storage: StorageService,
    private readonly categories: SharedCategoriesService,
  ) {}

  // ---------------------------------------------------------------- branding (Settings → Studio details)

  async branding(studioId: string): Promise<CqBrandingDto> {
    const s = await this.prisma.studioQuoteSettings.findUnique({ where: { studioId } })
    return { tagline: s?.tagline ?? null, brandColour: s?.brandColour ?? CQ_DEFAULT_BRAND, contactName: s?.contactName ?? null, contactRole: s?.contactRole ?? null }
  }

  async saveBranding(studioId: string, b: { tagline?: string; brandColour?: string; contactName?: string; contactRole?: string }): Promise<CqBrandingDto> {
    const data = { tagline: b.tagline ?? null, brandColour: b.brandColour?.toUpperCase() ?? null, contactName: b.contactName ?? null, contactRole: b.contactRole ?? null }
    await this.prisma.studioQuoteSettings.upsert({ where: { studioId }, create: { studioId, ...data }, update: data })
    return this.branding(studioId)
  }

  async defaults(studioId: string): Promise<CqDefaultsDto> {
    const [s, branding, owner, formats] = await Promise.all([
      this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true, phone: true, email: true, website: true, logoFileId: true } }),
      this.branding(studioId),
      this.prisma.user.findFirst({ where: { studioId, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, select: { name: true, phone: true, email: true } }),
      this.prisma.quotationFormat.findMany({ where: { studioId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, isDefault: true } }),
    ])
    return {
      studioName: s.name,
      hasLogo: Boolean(s.logoFileId),
      branding,
      contact: {
        name: branding.contactName ?? owner?.name ?? null,
        role: branding.contactRole ?? (owner ? 'Owner' : null),
        phone: s.phone ?? owner?.phone ?? null,
        email: s.email ?? owner?.email ?? null,
        website: s.website ?? null,
      },
      formats,
    }
  }

  // ---------------------------------------------------------------- templates (Customize format)

  private formatDto(f: { id: string; name: string; isDefault: boolean; config: Prisma.JsonValue; updatedAt: Date }): CqFormatDto {
    return { id: f.id, name: f.name, isDefault: f.isDefault, config: cqFormatOf(f.config), updatedAt: f.updatedAt.toISOString() }
  }

  async formats(studioId: string): Promise<CqFormatDto[]> {
    const list = await this.prisma.quotationFormat.findMany({ where: { studioId }, orderBy: { createdAt: 'asc' } })
    return list.map((f) => this.formatDto(f))
  }

  private async ownFormat(studioId: string, id: string) {
    const f = await this.prisma.quotationFormat.findFirst({ where: { id, studioId } })
    if (!f) throw notFound('Template')
    return f
  }

  /** Template names are unique per studio (ignoring capitals), so the Template box never shows two alike. */
  private async assertFreeName(studioId: string, name: string, exceptId?: string) {
    const same = await this.prisma.quotationFormat.findFirst({ where: { studioId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } })
    if (same) throw conflict('You already have a template with this name', { name: 'You already have a template with this name' })
  }

  async createFormat(studioId: string, body: CqFormatBody): Promise<CqFormatDto> {
    await this.usage.assertWritable(studioId)
    if ((await this.prisma.quotationFormat.count({ where: { studioId } })) >= CQ_FORMATS_MAX) throw badRequest(`You can have at most ${CQ_FORMATS_MAX} templates besides Classic. Delete one to add another.`)
    await this.assertFreeName(studioId, body.name)
    const f = await this.prisma.quotationFormat.create({ data: { studioId, name: body.name, config: body.config as unknown as Prisma.InputJsonValue } })
    return this.formatDto(f)
  }

  async updateFormat(studioId: string, id: string, body: CqFormatBody): Promise<CqFormatDto> {
    await this.usage.assertWritable(studioId)
    await this.ownFormat(studioId, id)
    await this.assertFreeName(studioId, body.name, id)
    const f = await this.prisma.quotationFormat.update({ where: { id }, data: { name: body.name, config: body.config as unknown as Prisma.InputJsonValue } })
    return this.formatDto(f)
  }

  /** Quotations that used it go back to the built-in design only when they are next drawn; the images already made stay. */
  async deleteFormat(studioId: string, id: string) {
    await this.ownFormat(studioId, id)
    await this.prisma.quotationFormat.delete({ where: { id } })
  }

  /** The template new quotations start with; null = the built-in Classic design. */
  async setDefaultFormat(studioId: string, formatId: string | null | undefined): Promise<CqFormatDto[]> {
    await this.usage.assertWritable(studioId)
    if (formatId) await this.ownFormat(studioId, formatId)
    await this.prisma.$transaction([
      this.prisma.quotationFormat.updateMany({ where: { studioId, isDefault: true }, data: { isDefault: false } }),
      ...(formatId ? [this.prisma.quotationFormat.update({ where: { id: formatId }, data: { isDefault: true } })] : []),
    ])
    return this.formats(studioId)
  }

  /** The template's settings for drawing, or null for the built-in design (no template, a deleted one, or one that changes nothing). */
  private async formatConfig(studioId: string, formatId: string | null | undefined): Promise<CqFormatConfig | null> {
    if (!formatId) return null
    const f = await this.prisma.quotationFormat.findFirst({ where: { id: formatId, studioId }, select: { config: true } })
    if (!f) return null
    const cfg = cqFormatOf(f.config)
    return cqIsDefaultFormat(cfg) ? null : cfg
  }

  /** A quotation can only use one of this studio's own templates. */
  private async assertFormat(studioId: string, formatId: string | null | undefined) {
    if (!formatId) return
    const f = await this.prisma.quotationFormat.findFirst({ where: { id: formatId, studioId }, select: { id: true } })
    if (!f) throw badRequest('Pick one of your templates', { formatId: 'This template no longer exists' })
  }

  // ---------------------------------------------------------------- list / read

  private dto(q: WithItems, latestHash: string | null, today: string): CustomerQuotationDto {
    const o = offerOf(q)
    return {
      id: q.id,
      number: q.number,
      customerName: q.customerName,
      phone: q.phone,
      event: q.event,
      eventDate: toIso(q.eventDate),
      endDate: toIso(q.endDate),
      location: q.location,
      title: q.title,
      pricePaise: q.pricePaise,
      finalPricePaise: cqFinalPaise(q.pricePaise, o, today),
      offerText: q.offerText,
      discountType: o.discountType,
      discountValue: q.discountValue,
      offerValidTill: o.offerValidTill,
      offerActive: cqOfferActive(o, today),
      contact: { name: q.contactName, role: q.contactRole, phone: q.contactPhone, email: q.contactEmail, website: q.contactWebsite },
      descriptions: rows(q.items, DESC).map((i) => ({ id: i.id, label: i.label, quantity: i.quantity ?? 1, icon: (i.icon as CqIcon) ?? cqIconFor(i.label), notes: i.notes })),
      extraEvents: q.events.map((e): CqExtraEventDto => ({
        id: e.id,
        event: e.event,
        eventDate: toIso(e.eventDate),
        endDate: toIso(e.endDate),
        location: e.location,
        descriptions: rows(q.items, DESC, e.id).map((i) => ({ id: i.id, label: i.label, quantity: i.quantity ?? 1, icon: (i.icon as CqIcon) ?? cqIconFor(i.label), notes: i.notes })),
      })),
      items: rows(q.items, DELIVERABLE).map((i) => ({ id: i.id, label: i.label })),
      formatId: q.formatId,
      status: q.status as CqStatus,
      bookingId: q.bookingId,
      currentVersion: q.currentVersion,
      changedSinceVersion: q.currentVersion > 0 && latestHash !== sourceHash(q, today),
      createdAt: q.createdAt.toISOString(),
      updatedAt: q.updatedAt.toISOString(),
    }
  }

  private async latestHashes(ids: string[]) {
    if (!ids.length) return new Map<string, string>()
    const vs = await this.prisma.customerQuotationVersion.findMany({ where: { quotationId: { in: ids } }, orderBy: { version: 'desc' }, select: { quotationId: true, dataSnapshot: true } })
    const m = new Map<string, string>()
    for (const v of vs) if (!m.has(v.quotationId)) m.set(v.quotationId, String((v.dataSnapshot as { sourceHash?: string })?.sourceHash ?? ''))
    return m
  }

  /**
   * Quotations whose customer matches (name, phone digits or number), newest first. `forBooking` (Add
   * booking's suggestions): only Draft / Sent / Accepted ones that have no booking yet.
   */
  async suggest(studioId: string, q: CqSuggestQuery): Promise<CqSuggestionDto[]> {
    const d = q.q.replace(/\D/g, '')
    const where: Prisma.CustomerQuotationWhereInput = {
      studioId,
      deletedAt: null,
      OR: [{ customerName: { contains: q.q, mode: 'insensitive' } }, { number: { contains: q.q, mode: 'insensitive' } }, ...(d.length >= 2 ? [{ phone: { contains: d } }] : [])],
      ...(q.forBooking ? { status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] }, bookingId: null } : {}),
    }
    const today = todayIST()
    const rows = await this.prisma.customerQuotation.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 8 })
    return rows.map((x) => ({
      id: x.id,
      number: x.number,
      customerName: x.customerName,
      phone: x.phone,
      event: x.event,
      eventDate: toIso(x.eventDate),
      endDate: x.endDate ? toIso(x.endDate) : null,
      location: x.location,
      finalPricePaise: cqFinalPaise(x.pricePaise, offerOf(x), today),
      status: x.status as CqStatus,
      bookingId: x.bookingId,
      updatedAt: x.updatedAt.toISOString(),
    }))
  }

  async list(studioId: string, q: CqListQuery): Promise<Paginated<CustomerQuotationDto>> {
    const where: Prisma.CustomerQuotationWhereInput = { studioId, deletedAt: null }
    if (q.status) where.status = q.status
    if (q.from || q.to) where.createdAt = { ...(q.from ? { gte: new Date(`${q.from}T00:00:00+05:30`) } : {}), ...(q.to ? { lt: new Date(new Date(`${q.to}T00:00:00+05:30`).getTime() + 24 * HOUR) } : {}) }
    if (q.q) {
      const d = q.q.replace(/\D/g, '')
      where.OR = [{ customerName: { contains: q.q, mode: 'insensitive' } }, { number: { contains: q.q, mode: 'insensitive' } }, ...(d.length >= 2 ? [{ phone: { contains: d } }] : [])]
    }
    const [list, total] = await Promise.all([
      this.prisma.customerQuotation.findMany({ where, include: WITH_ROWS, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.customerQuotation.count({ where }),
    ])
    const hashes = await this.latestHashes(list.map((x) => x.id))
    const today = todayIST()
    return paginate(
      list.map((x) => this.dto(x, hashes.get(x.id) ?? null, today)),
      total,
      q,
    )
  }

  private async quotation(studioId: string, id: string): Promise<WithItems> {
    const q = await this.prisma.customerQuotation.findFirst({ where: { id, studioId, deletedAt: null }, include: WITH_ROWS })
    if (!q) throw notFound('Quotation')
    return q
  }

  private versionDto(q: { number: string; customerName: string }, v: { version: number; createdAt: Date; imageKey: string; pdfKey: string }): CqVersionDto {
    const base = `${q.number} ${q.customerName}`.replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '-') || 'quotation'
    const name = `${base}${v.version > 1 ? `-v${v.version}` : ''}`
    return { version: v.version, createdAt: v.createdAt.toISOString(), imageUrl: signCqFile(v.imageKey, 'image/jpeg', `${name}.jpg`), pdfUrl: signCqFile(v.pdfKey, 'application/pdf', `${name}.pdf`) }
  }

  async detail(studioId: string, id: string): Promise<CustomerQuotationDetailDto> {
    const q = await this.quotation(studioId, id)
    const versions = await this.prisma.customerQuotationVersion.findMany({ where: { quotationId: id }, orderBy: { version: 'desc' } })
    const latest = versions[0] ? String((versions[0].dataSnapshot as { sourceHash?: string })?.sourceHash ?? '') : null
    return { ...this.dto(q, latest, todayIST()), versions: versions.map((v) => this.versionDto(q, v)) }
  }

  // ---------------------------------------------------------------- write

  private itemRows(input: CustomerQuotationOutput) {
    return [
      ...input.descriptions.map((d, position) => ({ kind: DESC, label: d.label, quantity: d.quantity, icon: d.icon ?? cqIconFor(d.label), notes: d.notes, position })),
      ...input.items.map((i, position) => ({ kind: DELIVERABLE, label: i.label, quantity: null, icon: null, notes: [] as string[], position })),
    ]
  }

  /** The next number for this studio: <initials>-0001, never reused (deleted ones count). */
  private async withNextNumber<T>(studioId: string, make: (seq: number, number: string) => Promise<T>): Promise<T> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true } })
    const initials = studioInitials(s.name)
    for (let attempt = 0; ; attempt++) {
      const last = await this.prisma.customerQuotation.aggregate({ where: { studioId }, _max: { seq: true } })
      const seq = (last._max.seq ?? 0) + 1
      try {
        return await make(seq, cqNumber(initials, seq))
      } catch (e) {
        if (!isUnique(e) || attempt >= 4) throw e
      }
    }
  }

  /** An extra event and its descriptions. */
  private async addEvent(tx: Prisma.TransactionClient, quotationId: string, position: number, e: CustomerQuotationOutput['extraEvents'][number]) {
    const ev = await tx.customerQuotationEvent.create({ data: { quotationId, position, event: e.event, eventDate: toDate(e.eventDate), endDate: e.endDate ? toDate(e.endDate) : null, location: e.location } })
    await tx.customerQuotationItem.createMany({
      data: e.descriptions.map((d, i) => ({ quotationId, eventId: ev.id, kind: DESC, label: d.label, quantity: d.quantity, icon: d.icon ?? cqIconFor(d.label), notes: d.notes, position: i })),
    })
    return ev
  }

  async create(studioId: string, input: CustomerQuotationOutput): Promise<CustomerQuotationDetailDto> {
    await this.usage.assertWritable(studioId)
    await this.assertFormat(studioId, input.formatId)
    const q = await this.withNextNumber(studioId, (seq, number) =>
      this.prisma.$transaction(async (tx) => {
        const c = await tx.customerQuotation.create({ data: { studioId, seq, number, ...columns(input), items: { create: this.itemRows(input) } } })
        for (const [i, e] of input.extraEvents.entries()) await this.addEvent(tx, c.id, i + 1, e)
        return c
      }),
    )
    await this.categoriesFor(studioId, input)
    return this.detail(studioId, q.id)
  }

  /**
   * Shared categories: a service typed into a description (not picked from Category) becomes a category with its
   * role ("TV" → "TV operator"), as "+ Add new category" would make it, so Assign team can fill it in. The
   * quotation is saved either way.
   */
  private async categoriesFor(studioId: string, input: CustomerQuotationOutput) {
    if (!config().SHARED_CATEGORIES_ENABLED) return
    try {
      await this.categories.ensureServices(studioId, [...input.descriptions, ...input.extraEvents.flatMap((e) => e.descriptions)].map((d) => d.label))
    } catch (e) {
      this.log.warn(`Categories for quotation services not added: ${(e as Error).message}`)
    }
  }

  /** Saves the changes. For a quotation that already has an image, the app then makes the new version's image. */
  async update(studioId: string, id: string, input: CustomerQuotationOutput): Promise<CustomerQuotationDetailDto> {
    await this.usage.assertWritable(studioId)
    await this.assertFormat(studioId, input.formatId)
    const q = await this.quotation(studioId, id)
    await this.prisma.$transaction(async (tx) => {
      await tx.customerQuotation.update({ where: { id }, data: columns(input) })

      // The extra events: kept by id, new ones created, removed ones deleted (their descriptions go with them).
      const eventIds: string[] = []
      for (const [i, e] of input.extraEvents.entries()) {
        const data = { position: i + 1, event: e.event, eventDate: toDate(e.eventDate), endDate: e.endDate ? toDate(e.endDate) : null, location: e.location }
        if (e.id && q.events.some((x) => x.id === e.id) && !eventIds.includes(e.id)) {
          await tx.customerQuotationEvent.update({ where: { id: e.id }, data })
          eventIds.push(e.id)
        } else {
          eventIds.push((await tx.customerQuotationEvent.create({ data: { quotationId: id, ...data } })).id)
        }
      }
      await tx.customerQuotationEvent.deleteMany({ where: { quotationId: id, id: { notIn: eventIds } } })

      // The rows: the first event's descriptions and the items to be delivered, then each extra event's descriptions.
      type Slot = { id?: string; eventId: string | null; row: { kind: string; label: string; quantity: number | null; icon: string | null; notes: string[]; position: number } }
      const slots: Slot[] = [
        ...input.descriptions.map((d, position): Slot => ({ id: d.id, eventId: null, row: { kind: DESC, label: d.label, quantity: d.quantity, icon: d.icon ?? cqIconFor(d.label), notes: d.notes, position } })),
        ...input.items.map((it, position): Slot => ({ id: it.id, eventId: null, row: { kind: DELIVERABLE, label: it.label, quantity: null, icon: null, notes: [], position } })),
        ...input.extraEvents.flatMap((e, i) =>
          e.descriptions.map((d, position): Slot => ({ id: d.id, eventId: eventIds[i], row: { kind: DESC, label: d.label, quantity: d.quantity, icon: d.icon ?? cqIconFor(d.label), notes: d.notes, position } })),
        ),
      ]
      const keep = new Set<string>()
      for (const { id: rowId, eventId, row } of slots) {
        const own = rowId && !keep.has(rowId) && q.items.some((i) => i.id === rowId && i.kind === row.kind && i.eventId === eventId)
        if (own) {
          keep.add(rowId!)
          await tx.customerQuotationItem.update({ where: { id: rowId }, data: row })
        } else {
          keep.add((await tx.customerQuotationItem.create({ data: { quotationId: id, eventId, ...row } })).id)
        }
      }
      await tx.customerQuotationItem.deleteMany({ where: { quotationId: id, id: { notIn: [...keep] } } })
    })
    await this.categoriesFor(studioId, input)
    return this.detail(studioId, id)
  }

  async duplicate(studioId: string, id: string): Promise<CustomerQuotationDetailDto> {
    await this.usage.assertWritable(studioId)
    const q = await this.quotation(studioId, id)
    const { id: _i, seq: _s, number: _n, status: _st, bookingId: _b, currentVersion: _v, createdAt: _c, updatedAt: _u, deletedAt: _d, items, events, ...rest } = q
    const copy = await this.withNextNumber(studioId, (seq, number) =>
      this.prisma.$transaction(async (tx) => {
        const c = await tx.customerQuotation.create({
          data: { ...rest, seq, number, items: { create: items.filter((i) => i.eventId === null).map((i) => ({ kind: i.kind, label: i.label, quantity: i.quantity, icon: i.icon, notes: i.notes, position: i.position })) } },
        })
        for (const e of events) {
          const ne = await tx.customerQuotationEvent.create({ data: { quotationId: c.id, position: e.position, event: e.event, eventDate: e.eventDate, endDate: e.endDate, location: e.location } })
          await tx.customerQuotationItem.createMany({
            data: items.filter((i) => i.eventId === e.id).map((i) => ({ quotationId: c.id, eventId: ne.id, kind: i.kind, label: i.label, quantity: i.quantity, icon: i.icon, notes: i.notes, position: i.position })),
          })
        }
        return c
      }),
    )
    return this.detail(studioId, copy.id)
  }

  async remove(studioId: string, id: string) {
    await this.quotation(studioId, id)
    await this.prisma.customerQuotation.update({ where: { id }, data: { deletedAt: new Date() } })
  }

  /** Sent, once the studio sends, downloads or copies the image (Accepted / Declined stay). */
  async markSent(studioId: string, id: string): Promise<CustomerQuotationDetailDto> {
    const q = await this.quotation(studioId, id)
    if (q.currentVersion === 0) throw badRequest('Generate the image first')
    if (q.status === 'DRAFT') await this.prisma.customerQuotation.update({ where: { id }, data: { status: 'SENT' } })
    return this.detail(studioId, id)
  }

  /** Accepted / Declined: set by the studio (an image can't tell anyone it was read). */
  async setStatus(studioId: string, id: string, status: 'ACCEPTED' | 'DECLINED'): Promise<CustomerQuotationDetailDto> {
    const q = await this.quotation(studioId, id)
    if (q.bookingId && status === 'DECLINED') throw conflict('This quotation already has a booking')
    await this.prisma.customerQuotation.update({ where: { id }, data: { status } })
    return this.detail(studioId, id)
  }

  /** The booking saved from Create booking. */
  async link(studioId: string, id: string, bookingId: string): Promise<CustomerQuotationDetailDto> {
    const q = await this.quotation(studioId, id)
    const b = await this.prisma.booking.findFirst({ where: { id: bookingId, studioId, deletedAt: null }, select: { id: true } })
    if (!b) throw notFound('Booking')
    if (q.bookingId && q.bookingId !== bookingId) throw conflict('This quotation is already linked to another booking')
    await this.prisma.customerQuotation.update({ where: { id }, data: { bookingId, status: 'ACCEPTED' } })
    return this.detail(studioId, id)
  }

  // ---------------------------------------------------------------- image

  private async logoDataUri(studioId: string): Promise<string | null> {
    const s = await this.prisma.studio.findUnique({ where: { id: studioId }, select: { logo: true } })
    const f = s?.logo
    if (!f || f.deletedAt) return null
    const stream = await this.storage.open(f.storageKey).catch(() => null)
    if (!stream) return null
    const chunks: Buffer[] = []
    for await (const c of stream as Readable) chunks.push(Buffer.from(c as Buffer))
    return `data:${f.mimeType};base64,${Buffer.concat(chunks).toString('base64')}`
  }

  /**
   * Everything the image shows. `contact` values that are empty are hidden. Text is cleaned again (older
   * quotations: "( 40 sheets)" → "(40 sheets)"). TOTAL is what the customer pays (after an active discount); the small
   * box has the amount before the discount, or the offer text.
   */
  async renderData(
    studioId: string,
    q: Omit<CustomerQuotation, 'id' | 'studioId' | 'seq' | 'number' | 'status' | 'bookingId' | 'currentVersion' | 'createdAt' | 'updatedAt' | 'deletedAt'>,
    descriptions: DescRow[],
    items: string[],
    today: string,
    extra: ExtraEventData[] = [],
  ): Promise<CqRenderData> {
    const [s, branding, logo, format] = await Promise.all([
      this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true } }),
      this.branding(studioId),
      this.logoDataUri(studioId),
      this.formatConfig(studioId, q.formatId),
    ])
    const t = (v: string | null) => (v ? cleanCqText(v) || null : null)
    const o: CqOffer = { offerText: t(q.offerText), discountType: q.discountType as QuotationDiscountType, discountValue: q.discountValue, offerValidTill: toIso(q.offerValidTill) }
    const eventDate = toIso(q.eventDate)
    const contact: CqContactDto = {
      name: t(q.contactName),
      role: t(q.contactRole),
      phone: q.contactPhone ? phoneLabel(q.contactPhone) : null,
      email: q.contactEmail || null,
      website: q.contactWebsite || null,
    }
    const box = cqTotalBox(q.pricePaise, o, today)
    const describe = (ds: DescRow[]) =>
      ds.map((d) => ({ label: cleanCqText(d.label), quantity: d.quantity ?? 1, icon: (d.icon as CqIcon) ?? cqIconFor(d.label), ...(d.notes?.length ? { notes: d.notes.map(cleanCqText) } : {}) }))
    // More than one event: every event (the first too) with its own descriptions, and one span of dates for the details card.
    const events: CqRenderEvent[] | null = extra.length
      ? [
          { event: cleanCqText(q.event), dateLabel: cqDateRange(eventDate, toIso(q.endDate)), location: cleanCqText(q.location), descriptions: describe(descriptions) },
          ...extra.map((e) => ({ event: cleanCqText(e.event), dateLabel: cqDateRange(toIso(e.eventDate), toIso(e.endDate)), location: cleanCqText(e.location), descriptions: describe(e.descriptions) })),
        ]
      : null
    const starts = [eventDate, ...extra.map((e) => toIso(e.eventDate))].sort()
    const ends = [toIso(q.endDate) ?? eventDate, ...extra.map((e) => toIso(e.endDate) ?? toIso(e.eventDate))].sort()
    return {
      studioName: cleanCqText(s.name),
      tagline: t(branding.tagline),
      brandColour: branding.brandColour,
      logoDataUri: logo,
      title: cleanCqText(q.title),
      customerName: cleanCqText(q.customerName),
      phone: phoneLabel(q.phone),
      event: cleanCqText(q.event),
      location: cleanCqText(q.location),
      dateLabel: events ? cqDateRange(starts[0], ends[ends.length - 1]) : cqDateRange(eventDate, toIso(q.endDate)),
      descriptions: describe(descriptions),
      ...(events ? { events } : {}),
      ...(format ? { format } : {}),
      items: items.map(cleanCqText),
      totalLabel: cqRupees(box.totalPaise),
      offer: box.offer,
      contact,
    }
  }

  /** What the image of the unsaved form shows (the browser draws it): nothing stored. */
  async preview(studioId: string, input: CustomerQuotationOutput): Promise<CqRenderData> {
    return this.renderData(
      studioId,
      columns(input),
      this.itemRows(input).filter((r) => r.kind === DESC),
      input.items.map((i) => i.label),
      todayIST(),
      input.extraEvents.map((e) => ({
        event: e.event,
        eventDate: toDate(e.eventDate),
        endDate: e.endDate ? toDate(e.endDate) : null,
        location: e.location,
        descriptions: e.descriptions.map((d) => ({ label: d.label, quantity: d.quantity, icon: d.icon ?? cqIconFor(d.label), notes: d.notes })),
      })),
    )
  }

  /** What the saved quotation's image shows, its hash, and the snapshot kept with a version. */
  private async shown(studioId: string, q: WithItems, today: string) {
    const data = await this.renderData(
      studioId,
      q,
      rows(q.items, DESC),
      rows(q.items, DELIVERABLE).map((i) => i.label),
      today,
      q.events.map((e) => toEventData(e, q.items)),
    )
    const { logoDataUri, ...rest } = data
    // The design's version too: a new design makes a new version on the next Generate / Resend.
    const shown = { ...rest, logo: logoDataUri ? createHash('sha256').update(logoDataUri).digest('hex').slice(0, 16) : null, design: QUOTE_DESIGN }
    const hash = createHash('sha256').update(JSON.stringify(shown)).digest('hex')
    return { data, hash, snapshot: { ...shown, shownHash: hash, sourceHash: sourceHash(q, today) } }
  }

  private latestVersion(id: string) {
    return this.prisma.customerQuotationVersion.findFirst({ where: { quotationId: id }, orderBy: { version: 'desc' } })
  }

  /** For the browser to draw the saved quotation: the data, its hash, and the version that already shows exactly this (else null). */
  async renderInfo(studioId: string, id: string): Promise<CqRenderInfoDto> {
    const q = await this.quotation(studioId, id)
    const [{ data, hash }, latest] = await Promise.all([this.shown(studioId, q, todayIST()), this.latestVersion(id)])
    return { data, hash, version: latest && snapHash(latest.dataSnapshot) === hash ? latest.version : null }
  }

  /**
   * Keeps the JPEG the browser drew (and its A4 PDF) as a new version. `hash` is the renderInfo hash the image
   * was drawn from: if the quotation changed since, 409. Nothing changed since the latest version → that one.
   */
  async generate(studioId: string, id: string, file: { buffer: Buffer } | undefined, hash: string): Promise<CustomerQuotationDetailDto> {
    await this.usage.assertWritable(studioId)
    const q = await this.quotation(studioId, id)
    const [{ hash: now, snapshot }, latest] = await Promise.all([this.shown(studioId, q, todayIST()), this.latestVersion(id)])
    if (hash !== now) throw conflict('The quotation changed while its image was being made. Please try again.')
    if (latest && snapHash(latest.dataSnapshot) === now) return this.detail(studioId, id)
    if (!file?.buffer?.length) throw badRequest('The quotation image is missing.')
    const meta = await sharp(file.buffer)
      .metadata()
      .catch(() => null)
    const ok = meta?.format === 'jpeg' && meta.width && meta.height && meta.width >= 300 && meta.width <= 2400 && meta.height >= 300 && meta.height <= 24_000 && (meta.channels === 3 || meta.channels === 1)
    if (!ok) throw badRequest('The quotation image must be a JPEG made by the app.')
    const jpeg = file.buffer
    const pdf = jpegToPdf(jpeg, meta.width!, meta.height!, { title: `Quotation ${q.number} – ${q.customerName}`, gray: meta.channels === 1 })
    const version = (latest?.version ?? 0) + 1
    const imageKey = `quotes/${studioId}/${id}/v${version}.jpg`
    const pdfKey = `quotes/${studioId}/${id}/v${version}.pdf`
    await this.storage.saveAt(imageKey, jpeg, 'image/jpeg')
    await this.storage.saveAt(pdfKey, pdf, 'application/pdf')
    try {
      await this.prisma.$transaction([
        this.prisma.customerQuotationVersion.create({ data: { quotationId: id, version, dataSnapshot: snapshot as unknown as Prisma.InputJsonValue, imageKey, pdfKey } }),
        this.prisma.customerQuotation.update({ where: { id }, data: { currentVersion: version } }),
      ])
    } catch (e) {
      // Two Generates at once: the other one made this version.
      if (!isUnique(e)) throw e
    }
    return this.detail(studioId, id)
  }

  /** A signed link's file. */
  async openFile(key: string) {
    return this.storage.open(key)
  }
}
