import { Injectable } from '@nestjs/common'
import {
  bookingDue,
  bookingInvoiceRatePaise,
  computeLine,
  formatINR,
  supplyTypeFor,
  todayIST,
  toPaise,
  type BookingInvoiceDto,
  type BookingInvoiceOutput,
  type BookingInvoicePaymentOutput,
  type InvoiceDetailDto,
  type InvoiceDto,
} from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { toDate } from '../common/util'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'
import { addPaymentVersion, latestBookingInvoice } from './booking-invoice-versions'
import { InvoicesService, invoiceStatus } from './invoices.service'

/** A booking's current invoice: not deleted and not cancelled. */
const current = { deletedAt: null, status: { not: 'CANCELLED' as const } }

/**
 * Invoice from a booking (the bookings table's Invoice column). The invoice is an ordinary GST invoice made by
 * InvoicesService (same numbering, same Billing page); this only fills it from the booking and remembers which
 * booking it came from. One current invoice per booking. Everything is scoped to the logged-in studio.
 */
@Injectable()
export class BookingInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly usage: UsageService,
  ) {}

  /** The current invoice of each of these bookings (bookings without one are left out). */
  async list(studioId: string, bookingIds: string[]): Promise<BookingInvoiceDto[]> {
    if (!bookingIds.length) return []
    const rows = await this.prisma.bookingInvoice.findMany({
      where: { studioId, bookingId: { in: bookingIds }, invoice: { studioId, ...current } },
      include: { invoice: { select: { number: true, status: true, dueDate: true } } },
      orderBy: { createdAt: 'asc' },
    })
    const byBooking = new Map(rows.map((r) => [r.bookingId, { bookingId: r.bookingId, invoiceId: r.invoiceId, number: r.invoice.number, status: invoiceStatus(r.invoice) }]))
    return [...byBooking.values()]
  }

  /** The booking's customer in the studio's client list (found by phone), added if not there yet. */
  private async client(studioId: string, name: string, phone: string) {
    const same = await this.prisma.client.findMany({ where: { studioId, phone, deletedAt: null }, orderBy: { createdAt: 'asc' } })
    const named = same.find((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase())
    return named ?? same[0] ?? (await this.prisma.client.create({ data: { studioId, name, phone } }))
  }

  async create(studioId: string, input: BookingInvoiceOutput): Promise<InvoiceDto> {
    const booking = await this.prisma.booking.findFirst({ where: { id: input.bookingId, studioId, deletedAt: null } })
    if (!booking) throw notFound('Booking')
    const already = (await this.list(studioId, [booking.id]))[0]
    if (already) throw conflict(`This booking already has invoice ${already.number}`)

    const studio = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { stateCode: true } })
    const supply = supplyTypeFor(studio.stateCode, input.placeOfSupply)
    const rate = bookingInvoiceRatePaise(toPaise(input.amount), input.gstRate, input.priceIncludesGst, supply)
    // The same checks as Billing → Create invoice (including "add your studio's state first"). The client is
    // filled in after them, so nothing is created for a form that is refused.
    const body = await this.invoices.validateBody(studioId, {
      clientId: booking.id,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      placeOfSupply: input.placeOfSupply,
      items: [{ description: input.description, sac: input.sac, qty: 1, rate: rate / 100, gstRate: input.gstRate }],
      milestones: [],
      notes: input.notes,
    })
    const total = computeLine({ qty: 1, ratePaise: rate, gstRate: input.gstRate }, supply).totalPaise
    if (input.received && toPaise(input.received) > total) {
      throw badRequest('Received is more than the invoice total', { received: 'This is more than the invoice total' })
    }

    const client = await this.client(studioId, booking.customerName, booking.phone)
    const invoice = await this.invoices.create(studioId, { ...body, clientId: client.id }, async (tx, invoiceId) => {
      // Two clicks at once must not make two invoices: the booking is locked while we look again.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE`
      const other = await tx.bookingInvoice.findFirst({ where: { bookingId: booking.id, invoice: current }, include: { invoice: { select: { number: true } } } })
      if (other) throw conflict(`This booking already has invoice ${other.invoice.number}`)
      await tx.bookingInvoice.create({ data: { studioId, bookingId: booking.id, invoiceId } })
    })
    if (!input.received) return invoice
    // What the customer already paid, so the invoice shows the right balance.
    return this.invoices.recordPayment(studioId, invoice.id, { amount: input.received, method: input.receivedMethod, paidOn: todayIST(), reference: 'Received with the booking' })
  }

  /**
   * "Update" on a booking's invoice: money received after it was made. The payment joins the invoice's
   * Payments received, the totals are worked out again, and the next invoice number is used; the earlier
   * invoice stays exactly as it was. The booking's own payments get the same entry, so its balance and its
   * payment reminders agree with the invoice (never more than the booking's order price, in case the
   * invoice has GST on top of it).
   */
  async addPayment(studioId: string, userId: string, bookingId: string, input: BookingInvoicePaymentOutput): Promise<InvoiceDetailDto> {
    await this.usage.assertWritable(studioId)
    if (!(await this.prisma.booking.findFirst({ where: { id: bookingId, studioId, deletedAt: null }, select: { id: true } }))) throw notFound('Booking')
    const amount = toPaise(input.amount)

    const created = await this.prisma.$transaction(async (tx) => {
      // Locked, so two updates at once can't both use the same balance or make the same number twice.
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`
      const prev = await latestBookingInvoice(tx, studioId, bookingId)
      if (!prev) throw conflict('This booking has no invoice yet. Create it first.')
      const balance = prev.total - prev.amountPaid
      if (balance <= 0) throw conflict(`Invoice ${prev.number} is already fully paid`)
      if (amount > balance) throw badRequest('Payment is more than the balance due', { amount: `The balance due is ${formatINR(balance)}` })

      const paidOn = toDate(input.paidOn)
      const made = await addPaymentVersion(tx, studioId, bookingId, prev, { amountPaise: amount, method: input.method, paidOn })

      const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderPricePaise: true, paidPaise: true } })
      const share = Math.min(amount, bookingDue(booking.orderPricePaise, booking.paidPaise))
      if (share > 0) {
        await tx.bookingPayment.create({ data: { studioId, bookingId, amountPaise: share, paidOn, isAdvance: false, createdById: userId } })
        await tx.booking.update({ where: { id: bookingId }, data: { paidPaise: { increment: share } } })
      }
      return made
    })
    return this.invoices.detail(studioId, created.id)
  }
}
