import { Injectable } from '@nestjs/common'
import {
  expenseTotals,
  reportJobs,
  reportSlots,
  todayIST,
  type ReportJobDetailDto,
  type ReportJobDto,
  type ReportOverviewDto,
  type ReportRange,
} from '@weddyzone/shared'
import { replacedInvoices } from '../billing/booking-invoice-versions'
import { InvoicesService, invoiceStatus } from '../billing/invoices.service'
import { notFound } from '../common/errors'
import { toIso } from '../common/util'
import { ExpensesService } from '../expenses/expenses.service'
import { PrismaService } from '../prisma/prisma.service'

const within = (date: string, r: ReportRange) => (!r.from || date >= r.from) && (!r.to || date <= r.to)

/**
 * Reports: reads only, never writes. Outstanding, overdue and expense totals come from the Billing and
 * Expenses services themselves, so they can't disagree with those pages. Everything is scoped by studioId.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly expenses: ExpensesService,
  ) {}

  /** The studio's bookings, events, invoices and expenses, and which booking or event each belongs to. */
  private async load(studioId: string) {
    const [bookings, events, invoices, entries, replaced] = await Promise.all([
      this.prisma.booking.findMany({
        where: { studioId, deletedAt: null },
        select: { id: true, customerName: true, phone: true, eventName: true, eventDate: true, endDate: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.event.findMany({ where: { studioId, deletedAt: null }, select: { id: true, title: true, date: true, client: { select: { name: true, phone: true } } } }),
      this.prisma.invoice.findMany({
        where: { studioId, deletedAt: null },
        select: {
          id: true,
          number: true,
          issueDate: true,
          dueDate: true,
          total: true,
          amountPaid: true,
          status: true,
          eventId: true,
          client: { select: { phone: true } },
          bookingLink: { select: { bookingId: true } },
          payments: { select: { amount: true, paidOn: true } },
        },
        orderBy: [{ issueDate: 'desc' }, { number: 'desc' }],
      }),
      this.prisma.expenseEntry.findMany({ where: { studioId, deletedAt: null }, select: { eventId: true, totalPaise: true, status: true, customer: { select: { phone: true } } } }),
      replacedInvoices(this.prisma, studioId),
    ])
    const jobOf = reportJobs(
      bookings.map((b) => ({ id: b.id, phone: b.phone, from: toIso(b.eventDate), to: toIso(b.endDate ?? b.eventDate) })),
      events.map((e) => ({ id: e.id, phone: e.client.phone, date: toIso(e.date) })),
    )
    return {
      bookings,
      events,
      replaced,
      invoices: invoices.map((i) => ({ ...i, job: jobOf({ phone: i.client.phone, bookingId: i.bookingLink?.bookingId, eventId: i.eventId }) })),
      entries: entries.map((e) => ({ ...e, job: jobOf({ phone: e.customer.phone, eventId: e.eventId }) })),
    }
  }

  /** Every booking and event (by its job key) with all its money. Only invoices Billing counts are added up. */
  private jobs(data: Awaited<ReturnType<ReportsService['load']>>) {
    const jobs = new Map<string, ReportJobDto>()
    const empty = { collectedPaise: 0, outstandingPaise: 0, overduePaise: 0, expensePaise: 0, profitPaise: 0, invoiceCount: 0 }
    for (const b of data.bookings) jobs.set(`booking:${b.id}`, { kind: 'booking', id: b.id, name: b.eventName, customer: b.customerName, date: toIso(b.eventDate), ...empty })
    for (const e of data.events) jobs.set(`event:${e.id}`, { kind: 'event', id: e.id, name: e.title, customer: e.client.name, date: toIso(e.date), ...empty })
    for (const i of data.invoices) {
      const job = i.job ? jobs.get(i.job) : undefined
      if (!job || data.replaced.has(i.id) || i.status === 'CANCELLED') continue
      const status = invoiceStatus(i)
      job.invoiceCount++
      job.collectedPaise += i.amountPaid
      if (status === 'PENDING') job.outstandingPaise += i.total - i.amountPaid
      if (status === 'OVERDUE') job.overduePaise += i.total - i.amountPaid
    }
    for (const e of data.entries) {
      const job = e.job ? jobs.get(e.job) : undefined
      if (job) job.expensePaise += e.totalPaise
    }
    for (const job of jobs.values()) job.profitPaise = job.collectedPaise - job.expensePaise
    return jobs
  }

  /**
   * Money received, one line per payment, on the invoices Billing counts as collected: their lines add up to
   * Billing's "Collected" exactly. (Anything paid with no payment line is dated at the invoice.)
   */
  private receipts(data: Awaited<ReturnType<ReportsService['load']>>) {
    return data.invoices
      .filter((i) => !data.replaced.has(i.id) && i.status !== 'CANCELLED')
      .flatMap((i) => {
        const lines = i.payments.map((p) => ({ date: toIso(p.paidOn), paise: p.amount }))
        const rest = i.amountPaid - lines.reduce((t, l) => t + l.paise, 0)
        return rest ? [...lines, { date: toIso(i.issueDate), paise: rest }] : lines
      })
  }

  /** Quotations sent (or received through an enquiry form) in the period, and how many became a booking. */
  private async conversion(studioId: string, range: ReportRange) {
    const createdAt =
      range.from || range.to
        ? { ...(range.from ? { gte: new Date(`${range.from}T00:00:00.000+05:30`) } : {}), ...(range.to ? { lte: new Date(`${range.to}T23:59:59.999+05:30`) } : {}) }
        : undefined
    const [own, received] = await Promise.all([
      this.prisma.customerQuotation.findMany({ where: { studioId, deletedAt: null, createdAt, OR: [{ status: { not: 'DRAFT' } }, { bookingId: { not: null } }] }, select: { bookingId: true } }),
      this.prisma.quotationResponse.findMany({ where: { studioId, deletedAt: null, createdAt }, select: { bookingId: true } }),
    ])
    const all = [...own, ...received]
    const ids = all.flatMap((q) => (q.bookingId ? [q.bookingId] : []))
    const alive = new Set((await this.prisma.booking.findMany({ where: { studioId, id: { in: ids }, deletedAt: null }, select: { id: true } })).map((b) => b.id))
    return { total: all.length, booked: all.filter((q) => q.bookingId && alive.has(q.bookingId)).length }
  }

  async overview(studioId: string, range: ReportRange): Promise<ReportOverviewDto> {
    const [data, issued, spent, byCategory, customers, byDate, quotations] = await Promise.all([
      this.load(studioId),
      this.invoices.summary(studioId, range),
      this.expenses.summary(studioId, range),
      this.expenses.byCategory(studioId, range),
      this.expenses.customers(studioId, { page: 1, limit: 100_000, search: undefined, ...range }),
      this.expenses.byDate(studioId, range),
      this.conversion(studioId, range),
    ])
    const receipts = this.receipts(data).filter((r) => within(r.date, range))
    const collectedPaise = receipts.reduce((t, r) => t + r.paise, 0)

    // An open end of the period: the chart runs from the first money to today (or the last money, if later).
    const dates = [...receipts.map((r) => r.date), ...byDate.map((e) => e.date)].sort()
    const today = todayIST()
    const from = range.from ?? dates[0] ?? range.to ?? today
    const last = range.to ?? [today, ...dates].sort().at(-1)!
    const { step, slots } = reportSlots(from, last < from ? from : last)
    const sum = (lines: { date: string }[], slot: { from: string; to: string }, paise: (i: number) => number) =>
      lines.reduce((t, l, i) => (l.date >= slot.from && l.date <= slot.to ? t + paise(i) : t), 0)

    const jobs = [...this.jobs(data).values()]
    return {
      revenue: { collectedPaise, outstandingPaise: issued.outstandingPaise, overduePaise: issued.overduePaise },
      expenses: { totalPaise: spent.totalPaise, paidPaise: spent.paidPaise, pendingPaise: spent.pendingPaise },
      profitPaise: collectedPaise - spent.totalPaise,
      bookings: data.bookings.filter((b) => within(toIso(b.eventDate), range)).length,
      quotations,
      step,
      trend: slots.map((slot) => ({
        ...slot,
        revenuePaise: sum(receipts, slot, (i) => receipts[i].paise),
        expensePaise: sum(byDate, slot, (i) => byDate[i].totalPaise),
      })),
      byCategory,
      byCustomer: customers.data
        .map((c) => ({
          customerId: c.customer.id,
          name: c.customer.name,
          phone: c.customer.phone,
          totalPaise: c.totalPaise,
          paidPaise: c.totalPaise - c.pendingPaise,
          pendingPaise: c.pendingPaise,
        }))
        .sort((a, b) => b.totalPaise - a.totalPaise || a.name.localeCompare(b.name)),
      // Events (from Photo Selection) are listed only when money is recorded on them.
      jobs: jobs
        .filter((j) => within(j.date, range) && (j.kind === 'booking' || j.invoiceCount > 0 || j.expensePaise > 0))
        .sort((a, b) => b.date.localeCompare(a.date) || a.customer.localeCompare(b.customer)),
    }
  }

  /** One booking or event: its money and every invoice Billing has for it, older versions marked. */
  async job(studioId: string, kind: 'booking' | 'event', id: string): Promise<ReportJobDetailDto> {
    const data = await this.load(studioId)
    const key = `${kind}:${id}`
    const job = this.jobs(data).get(key)
    if (!job) throw notFound(kind === 'booking' ? 'Booking' : 'Event')
    const spent = expenseTotals(data.entries.filter((e) => e.job === key).map((e) => ({ status: e.status, totalPaise: e.totalPaise })))
    return {
      ...job,
      expensePaidPaise: spent.paidPaise,
      expensePendingPaise: spent.pendingPaise,
      invoices: data.invoices
        .filter((i) => i.job === key)
        .map((i) => ({
          id: i.id,
          number: i.number,
          issueDate: toIso(i.issueDate),
          dueDate: toIso(i.dueDate),
          amountPaise: i.total,
          paidPaise: i.amountPaid,
          status: invoiceStatus(i),
          replacedBy: data.replaced.get(i.id)?.number ?? null,
        })),
    }
  }
}
