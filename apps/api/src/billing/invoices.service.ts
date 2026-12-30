import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import {
  computeInvoiceTotals,
  financialYearStart,
  formatInvoiceNumber,
  makeInvoiceSchema,
  supplierGstinFor,
  toPaise,
  todayIST,
  type InvoiceDetailDto,
  type InvoiceDto,
  type InvoiceEarlierDto,
  type InvoiceEffectiveStatus,
  type InvoiceOutput,
  type InvoiceSummaryDto,
  type ListQuery,
  type recordPaymentSchema,
} from '@weddyzone/shared'
import type { z } from 'zod'
import { badRequest, conflict, notFound } from '../common/errors'
import { nextSequence, paginate, skipTake, toDate, toIso } from '../common/util'
import { clientRef, eventRef } from '../core/mappers'
import { MessagingService, type OutgoingMessage } from '../core/messaging.service'
import { NotificationsService } from '../core/notifications.service'
import { StudioMapper } from '../core/studio.mapper'
import { PrismaService, type Tx } from '../prisma/prisma.service'
import { replacedInvoices } from './booking-invoice-versions'

const include = { client: true, event: true } satisfies Prisma.InvoiceInclude
type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof include }>

/** OVERDUE is derived on read: unpaid and the due date is before today (IST). */
export function invoiceStatus(i: { status: InvoiceRow['status']; dueDate: Date }, today = todayIST()): InvoiceEffectiveStatus {
  if (i.status === 'PENDING' && toIso(i.dueDate) < today) return 'OVERDUE'
  return i.status
}

/** How the invoice image travels: shared as a file (phone), copied or downloaded (computer). */
export type InvoiceDelivery = 'share' | 'copy' | 'download'

const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly studios: StudioMapper,
    private readonly messaging: MessagingService,
    private readonly notifications: NotificationsService,
  ) {}

  toDto(i: InvoiceRow): InvoiceDto {
    return {
      id: i.id,
      number: i.number,
      client: { ...clientRef(i.client), email: i.client.email, city: i.client.city, stateCode: i.client.stateCode },
      event: i.event ? eventRef(i.event) : null,
      issueDate: toIso(i.issueDate),
      dueDate: toIso(i.dueDate),
      placeOfSupply: i.placeOfSupply,
      supplyType: i.supplierState === i.placeOfSupply ? 'INTRA' : 'INTER',
      supplierGstin: i.supplierGstin,
      subtotalPaise: i.subtotal,
      cgstPaise: i.cgst,
      sgstPaise: i.sgst,
      igstPaise: i.igst,
      totalPaise: i.total,
      amountPaidPaise: i.amountPaid,
      balancePaise: i.status === 'CANCELLED' ? 0 : i.total - i.amountPaid,
      status: invoiceStatus(i),
      notes: i.notes,
      createdAt: i.createdAt.toISOString(),
    }
  }

  private statusWhere(status: string | undefined): Prisma.InvoiceWhereInput {
    const today = toDate(todayIST())
    switch (status) {
      case 'PENDING':
        return { status: 'PENDING', dueDate: { gte: today } }
      case 'OVERDUE':
        return { status: 'PENDING', dueDate: { lt: today } }
      case 'UNPAID':
        return { status: 'PENDING' }
      case 'PAID':
        return { status: 'PAID' }
      case 'CANCELLED':
        return { status: 'CANCELLED' }
      default:
        return {}
    }
  }

  /**
   * Billing's list: one row per booking's invoice (its newest version). The older versions it replaced are not rows;
   * each row carries them as `earlier` for "View history". Display only: nothing is changed, merged or deleted. A search
   * that matches an older version's number (or client / event) shows the row of the newest version.
   */
  async list(studioId: string, q: ListQuery) {
    const text = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined
    const replaced = await replacedInvoices(this.prisma, studioId)
    const olderIds = [...replaced.keys()]
    const textWhere = (t: NonNullable<typeof text>): Prisma.InvoiceWhereInput[] => [{ number: t }, { client: { name: t } }, { event: { title: t } }]
    const newestOfMatchingOlder =
      text && olderIds.length
        ? (await this.prisma.invoice.findMany({ where: { studioId, deletedAt: null, id: { in: olderIds }, OR: textWhere(text) }, select: { id: true } })).map((r) => replaced.get(r.id)!.id)
        : []
    const where: Prisma.InvoiceWhereInput = {
      studioId,
      deletedAt: null,
      ...this.statusWhere(q.status),
      ...(olderIds.length ? { id: { notIn: olderIds } } : {}),
      ...(text ? { OR: [...textWhere(text), ...(newestOfMatchingOlder.length ? [{ id: { in: newestOfMatchingOlder } }] : [])] } : {}),
    }
    const dir = q.sort?.startsWith('-') ? 'desc' : 'asc'
    const field = q.sort?.replace('-', '')
    const orderBy: Prisma.InvoiceOrderByWithRelationInput[] =
      field === 'dueDate' ? [{ dueDate: dir }] : field === 'total' ? [{ total: dir }] : [{ issueDate: 'desc' }, { number: 'desc' }]
    const [rows, total] = await Promise.all([this.prisma.invoice.findMany({ where, include, orderBy, ...skipTake(q) }), this.prisma.invoice.count({ where })])
    const onPage = new Set(rows.map((r) => r.id))
    const earlierIds = olderIds.filter((id) => onPage.has(replaced.get(id)!.id))
    const earlierRows = earlierIds.length ? await this.prisma.invoice.findMany({ where: { id: { in: earlierIds }, studioId, deletedAt: null }, orderBy: [{ issueDate: 'desc' }, { number: 'desc' }] }) : []
    const earlier = new Map<string, InvoiceEarlierDto[]>()
    for (const e of earlierRows) {
      const newest = replaced.get(e.id)!.id
      const list = earlier.get(newest) ?? []
      list.push({ id: e.id, number: e.number, issueDate: toIso(e.issueDate), dueDate: toIso(e.dueDate), totalPaise: e.total, status: invoiceStatus(e) })
      earlier.set(newest, list)
    }
    return paginate(rows.map((r) => ({ ...this.toDto(r), replacedBy: null, earlier: earlier.get(r.id) ?? [] })), total, q)
  }

  /** `issued`: only invoices issued in these dates (the Reports page). Billing gives none and counts all. */
  async summary(studioId: string, issued?: { from?: string; to?: string }): Promise<InvoiceSummaryDto> {
    const issueDate = issued?.from || issued?.to ? { ...(issued.from ? { gte: toDate(issued.from) } : {}), ...(issued.to ? { lte: toDate(issued.to) } : {}) } : undefined
    const [all, replaced] = await Promise.all([
      this.prisma.invoice.findMany({ where: { studioId, deletedAt: null, issueDate }, select: { id: true, status: true, dueDate: true, total: true, amountPaid: true } }),
      replacedInvoices(this.prisma, studioId),
    ])
    // An older version of a booking's invoice is the same sale as the newer one: counted once.
    const rows = all.filter((r) => !replaced.has(r.id))
    const s: InvoiceSummaryDto = {
      outstandingPaise: 0,
      overduePaise: 0,
      collectedPaise: 0,
      counts: { all: rows.length, pending: 0, overdue: 0, paid: 0, cancelled: 0 },
    }
    for (const r of rows) {
      const st = invoiceStatus(r)
      s.collectedPaise += r.status === 'CANCELLED' ? 0 : r.amountPaid
      if (st === 'PENDING') {
        s.outstandingPaise += r.total - r.amountPaid
        s.counts.pending++
      } else if (st === 'OVERDUE') {
        s.overduePaise += r.total - r.amountPaid
        s.counts.overdue++
      } else if (st === 'PAID') s.counts.paid++
      else s.counts.cancelled++
    }
    return s
  }

  private async find(studioId: string, id: string) {
    const i = await this.prisma.invoice.findFirst({ where: { id, studioId, deletedAt: null }, include })
    if (!i) throw notFound('Invoice')
    return i
  }

  async detail(studioId: string, id: string): Promise<InvoiceDetailDto> {
    const i = await this.find(studioId, id)
    const [items, milestones, payments, studio, link] = await Promise.all([
      this.prisma.invoiceItem.findMany({ where: { invoiceId: id }, orderBy: { position: 'asc' } }),
      this.prisma.milestone.findMany({ where: { invoiceId: id }, orderBy: { position: 'asc' } }),
      this.prisma.invoicePayment.findMany({ where: { invoiceId: id }, orderBy: { paidOn: 'asc' } }),
      this.studios.dto(studioId),
      this.prisma.bookingInvoice.findFirst({ where: { invoiceId: id, studioId }, select: { booking: { select: { eventName: true, eventDate: true, endDate: true, location: true } } } }),
    ])
    const b = link?.booking
    const e = i.event
    const [replaced, versions] = await Promise.all([replacedInvoices(this.prisma, studioId), this.versions(studioId, id)])
    return {
      ...this.toDto(i),
      replacedBy: replaced.get(id) ?? null,
      versions,
      occasion: b
        ? { name: b.eventName, date: toIso(b.eventDate), endDate: b.endDate ? toIso(b.endDate) : null, location: b.location }
        : e
          ? { name: e.title, date: toIso(e.date), endDate: null, location: [e.venue, e.city].filter(Boolean).join(', ') || null }
          : null,
      items: items.map((it) => ({
        id: it.id,
        description: it.description,
        sac: it.sac,
        qty: it.qty,
        ratePaise: it.rate,
        gstRate: it.gstRate,
        taxablePaise: it.taxable,
        taxPaise: it.tax,
        totalPaise: it.total,
      })),
      milestones: milestones.map((m) => ({ id: m.id, label: m.label, amountPaise: m.amount, dueDate: toIso(m.dueDate), paidAt: m.paidAt?.toISOString() ?? null })),
      payments: payments.map((p) => ({
        id: p.id,
        amountPaise: p.amount,
        method: p.method,
        paidOn: toIso(p.paidOn),
        reference: p.reference,
        createdAt: p.createdAt.toISOString(),
      })),
      studio,
    }
  }

  /** Every invoice made for the same booking as this one, newest first; empty when this is the only one. */
  private async versions(studioId: string, id: string) {
    const link = await this.prisma.bookingInvoice.findFirst({ where: { invoiceId: id, studioId }, select: { bookingId: true } })
    if (!link) return []
    const rows = await this.prisma.bookingInvoice.findMany({
      where: { studioId, bookingId: link.bookingId, invoice: { deletedAt: null } },
      include: { invoice: true },
      orderBy: [{ createdAt: 'desc' }, { invoice: { number: 'desc' } }],
    })
    if (rows.length < 2) return []
    return rows.map(({ invoice: v }) => ({ id: v.id, number: v.number, issueDate: toIso(v.issueDate), totalPaise: v.total, status: invoiceStatus(v) }))
  }

  /** An older version stays as it was: payments and cancelling belong to the newest one. */
  private async assertCurrent(studioId: string, id: string) {
    const newer = (await replacedInvoices(this.prisma, studioId)).get(id)
    if (newer) throw conflict(`This invoice was replaced by ${newer.number}`)
  }

  /** Validates with the studio's own state (decides CGST+SGST vs IGST for the milestone check). */
  async validateBody(studioId: string, raw: unknown): Promise<InvoiceOutput> {
    const studio = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId } })
    if (!studio.stateCode) {
      throw badRequest("Add your studio's state in My Profile before creating invoices — it decides CGST/SGST vs IGST.")
    }
    return makeInvoiceSchema(studio.stateCode).parse(raw ?? {})
  }

  /**
   * Creates the invoice and takes the next number in the financial-year series
   * inside the same transaction, so numbers are gap-free and never duplicated.
   * `also`: more to save with it (if it throws, no invoice is made and no number used).
   */
  async create(studioId: string, body: InvoiceOutput, also?: (tx: Tx, invoiceId: string) => Promise<void>) {
    const studio = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId } })
    const client = await this.prisma.client.findFirst({ where: { id: body.clientId, studioId, deletedAt: null } })
    if (!client) throw badRequest('Client not found', { clientId: 'Select one of your clients' })
    if (body.eventId) {
      const event = await this.prisma.event.findFirst({ where: { id: body.eventId, studioId, deletedAt: null } })
      if (!event) throw badRequest('Event not found', { eventId: 'Select one of your events' })
    }
    const lines = body.items.map((i) => ({ qty: i.qty, ratePaise: toPaise(i.rate), gstRate: i.gstRate }))
    const totals = computeInvoiceTotals(lines, studio.stateCode, body.placeOfSupply)
    const fy = financialYearStart(body.issueDate)
    // This invoice only: the form's "Charge GST on this invoice" switch wins over the studio's Billing setting (which it never changes).
    if (body.taxEnabled === true && !studio.gstin) throw badRequest('Add your GSTIN to charge GST on this invoice', { taxEnabled: 'Enter your GSTIN to charge GST on this invoice' })
    const supplierGstin = body.taxEnabled === undefined ? supplierGstinFor(studio) : body.taxEnabled ? studio.gstin : null

    const created = await this.prisma.$transaction(async (tx: Tx) => {
      const seq = await nextSequence(tx, studioId, `INV-${fy}`, 1)
      const invoice = await tx.invoice.create({
        data: {
          studioId,
          number: formatInvoiceNumber(fy, seq),
          clientId: client.id,
          eventId: body.eventId ?? null,
          issueDate: toDate(body.issueDate),
          dueDate: toDate(body.dueDate),
          placeOfSupply: body.placeOfSupply,
          supplierState: studio.stateCode,
          // Tax lines show on this invoice only if tax is on for it (the form's switch, else the studio's setting right now); saved here, so it never changes later.
          supplierGstin,
          subtotal: totals.subtotalPaise,
          cgst: totals.cgstPaise,
          sgst: totals.sgstPaise,
          igst: totals.igstPaise,
          total: totals.totalPaise,
          notes: body.notes ?? null,
          items: {
            create: body.items.map((it, idx) => ({
              position: idx,
              description: it.description,
              sac: it.sac,
              qty: it.qty,
              rate: toPaise(it.rate),
              gstRate: it.gstRate,
              taxable: totals.lines[idx].taxablePaise,
              tax: totals.lines[idx].cgstPaise + totals.lines[idx].sgstPaise + totals.lines[idx].igstPaise,
              total: totals.lines[idx].totalPaise,
            })),
          },
          milestones: {
            create: body.milestones.map((m, idx) => ({ position: idx, label: m.label, amount: toPaise(m.amount), dueDate: toDate(m.dueDate) })),
          },
        },
        include,
      })
      await also?.(tx, invoice.id)
      return invoice
    })
    return this.toDto(created)
  }

  /** Records a (partial) payment. Milestones are marked paid in order as payments cover them. */
  async recordPayment(studioId: string, id: string, body: z.output<typeof recordPaymentSchema>) {
    const inv = await this.find(studioId, id)
    await this.assertCurrent(studioId, id)
    if (inv.status === 'CANCELLED') throw conflict('This invoice is cancelled')
    if (inv.status === 'PAID') throw conflict('This invoice is already fully paid')
    const amount = toPaise(body.amount)
    const balance = inv.total - inv.amountPaid
    if (amount > balance) {
      throw badRequest('Payment is more than the balance due', { amount: `The balance due is ${inr(balance)}` })
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.invoicePayment.create({
        data: { invoiceId: id, amount, method: body.method, paidOn: toDate(body.paidOn), reference: body.reference ?? null },
      })
      const paidTotal = inv.amountPaid + amount
      const fullyPaid = paidTotal >= inv.total
      const milestones = await tx.milestone.findMany({ where: { invoiceId: id }, orderBy: { position: 'asc' } })
      let covered = 0
      for (const m of milestones) {
        covered += m.amount
        if (!m.paidAt && covered <= paidTotal) await tx.milestone.update({ where: { id: m.id }, data: { paidAt: new Date() } })
      }
      return tx.invoice.update({
        where: { id },
        data: { amountPaid: paidTotal, ...(fullyPaid ? { status: 'PAID', paidAt: new Date() } : {}) },
        include,
      })
    })
    if (updated.status === 'PAID') {
      await this.notifications.notify(studioId, {
        type: 'INVOICE_PAID',
        title: updated.client.name,
        body: `paid invoice ${updated.number} in full (${inr(updated.total)})`,
        link: `/billing?invoice=${updated.id}`,
        icon: 'credit-card',
      })
    }
    return this.toDto(updated)
  }

  async markPaid(studioId: string, id: string, method: z.output<typeof recordPaymentSchema>['method']) {
    const inv = await this.find(studioId, id)
    if (inv.status !== 'PENDING') throw conflict(inv.status === 'PAID' ? 'This invoice is already paid' : 'This invoice is cancelled')
    return this.recordPayment(studioId, id, { amount: (inv.total - inv.amountPaid) / 100, method, paidOn: todayIST(), reference: undefined })
  }

  async cancel(studioId: string, id: string) {
    const inv = await this.find(studioId, id)
    await this.assertCurrent(studioId, id)
    if (inv.status === 'CANCELLED') throw conflict('This invoice is already cancelled')
    if (inv.amountPaid > 0) {
      throw conflict('Payments were recorded on this invoice, so it cannot be cancelled. Issue a credit note outside the app instead.')
    }
    const updated = await this.prisma.invoice.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() }, include })
    return this.toDto(updated)
  }

  /**
   * The WhatsApp message for an invoice. With its image, the customer gets the image alone: no caption from a
   * phone and nothing typed in the chat on a computer. The line here is only for the message log.
   */
  private async outgoing(studioId: string, id: string, delivery?: InvoiceDelivery): Promise<OutgoingMessage> {
    const inv = await this.find(studioId, id)
    if (inv.status === 'CANCELLED') throw conflict('This invoice is cancelled')
    const dto = this.toDto(inv)
    return {
      templateKey: 'INVOICE_SEND',
      ...(delivery ? { text: `Invoice ${inv.number} sent as an image`, chatOnly: true } : {}),
      toName: inv.client.name,
      toPhone: inv.client.phone,
      vars: {
        invoiceNumber: inv.number,
        amount: inr(inv.total),
        balance: inr(dto.balancePaise),
        dueDate: new Date(inv.dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
        eventTitle: inv.event?.title ?? '',
      },
      ref: { type: 'invoice', id: inv.id },
    }
  }

  /** What a send will cost, before sending. Nothing is charged. */
  async sendPreview(studioId: string, id: string) {
    return this.messaging.preview(studioId, await this.outgoing(studioId, id, 'share'))
  }

  async send(studioId: string, id: string, delivery?: InvoiceDelivery) {
    return this.messaging.send(studioId, await this.outgoing(studioId, id, delivery))
  }
}
