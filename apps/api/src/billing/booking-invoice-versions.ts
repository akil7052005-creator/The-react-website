// A booking's invoice versions. When a booking's order price or advance is edited, a new invoice is made with
// the next number; the earlier one is never changed. The newest one (not cancelled or deleted) is the current
// one, and only it counts in Billing's money totals.

import {
  BOOKING_PAYMENT_REF,
  bookingInvoiceRatePaise,
  computeInvoiceTotals,
  financialYearStart,
  formatInvoiceNumber,
  invoiceIncludedGst,
  type PaymentMethod,
  revisedPaidPaise,
  supplierGstinFor,
  supplyTypeFor,
  todayIST,
} from '@weddyzone/shared'
import { nextSequence, toDate, toIso } from '../common/util'
import type { PrismaService, Tx } from '../prisma/prisma.service'

const current = { deletedAt: null, status: { not: 'CANCELLED' as const } }

/** Every older version of a booking invoice → the version that replaced it. */
export async function replacedInvoices(db: PrismaService | Tx, studioId: string): Promise<Map<string, { id: string; number: string }>> {
  const links = await db.bookingInvoice.findMany({
    where: { studioId, invoice: { deletedAt: null } },
    select: { bookingId: true, invoiceId: true, invoice: { select: { number: true, status: true } } },
    orderBy: [{ createdAt: 'asc' }, { invoice: { number: 'asc' } }],
  })
  const latest = new Map<string, { id: string; number: string }>()
  for (const l of links) if (l.invoice.status !== 'CANCELLED') latest.set(l.bookingId, { id: l.invoiceId, number: l.invoice.number })
  const out = new Map<string, { id: string; number: string }>()
  for (const l of links) {
    const newest = latest.get(l.bookingId)
    if (newest && newest.id !== l.invoiceId && l.invoice.status !== 'CANCELLED') out.set(l.invoiceId, newest)
  }
  return out
}

/** Days between two dates (never negative). */
const days = (from: Date, to: Date) => Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000))

/** The booking's newest invoice that is not cancelled or deleted, with what it is made of. */
export function latestBookingInvoice(tx: Tx, studioId: string, bookingId: string) {
  return tx.bookingInvoice
    .findFirst({
      where: { studioId, bookingId, invoice: current },
      orderBy: [{ createdAt: 'desc' }, { invoice: { number: 'desc' } }],
      include: { invoice: { include: { items: { orderBy: { position: 'asc' } }, payments: { orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] } } } },
    })
    .then((link) => link?.invoice ?? null)
}
export type LatestBookingInvoice = NonNullable<Awaited<ReturnType<typeof latestBookingInvoice>>>

/**
 * The invoice's next version with one more payment: the same items and totals, every earlier payment kept as
 * it was (that is the "Payments received" history), and the new one added. It takes the next number; the
 * earlier version is not touched. `prev` is the booking's newest invoice, read inside the same transaction.
 */
export async function addPaymentVersion(
  tx: Tx,
  studioId: string,
  bookingId: string,
  prev: LatestBookingInvoice,
  payment: { amountPaise: number; method: PaymentMethod; paidOn: Date },
): Promise<{ id: string; number: string }> {
  // A new version is a new invoice: whether it shows tax lines follows the studio's setting now, as for any new invoice.
  const studio = await tx.studio.findUniqueOrThrow({ where: { id: studioId }, select: { gstin: true, taxEnabled: true } })
  const today = todayIST()
  const issueDate = toDate(today)
  const dueDate = toIso(prev.dueDate) >= today ? prev.dueDate : new Date(issueDate.getTime() + days(prev.issueDate, prev.dueDate) * 86_400_000)
  const paid = prev.amountPaid + payment.amountPaise
  const fullyPaid = prev.total > 0 && paid >= prev.total
  const fy = financialYearStart(today)

  const seq = await nextSequence(tx, studioId, `INV-${fy}`, 1)
  const invoice = await tx.invoice.create({
    data: {
      studioId,
      number: formatInvoiceNumber(fy, seq),
      clientId: prev.clientId,
      eventId: prev.eventId,
      issueDate,
      dueDate,
      placeOfSupply: prev.placeOfSupply,
      supplierState: prev.supplierState,
      supplierGstin: supplierGstinFor(studio),
      subtotal: prev.subtotal,
      cgst: prev.cgst,
      sgst: prev.sgst,
      igst: prev.igst,
      total: prev.total,
      amountPaid: paid,
      ...(fullyPaid ? { status: 'PAID' as const, paidAt: new Date() } : {}),
      notes: prev.notes,
      items: {
        create: prev.items.map((it) => ({
          position: it.position,
          description: it.description,
          sac: it.sac,
          qty: it.qty,
          rate: it.rate,
          gstRate: it.gstRate,
          taxable: it.taxable,
          tax: it.tax,
          total: it.total,
        })),
      },
      payments: {
        create: [
          ...prev.payments.map((p) => ({ amount: p.amount, method: p.method, paidOn: p.paidOn, reference: p.reference })),
          { amount: payment.amountPaise, method: payment.method, paidOn: payment.paidOn, reference: null },
        ],
      },
    },
    select: { id: true, number: true },
  })
  await tx.bookingInvoice.create({ data: { studioId, bookingId, invoiceId: invoice.id } })
  return invoice
}

/**
 * Makes the booking invoice's next version from the booking's new price and received amount, inside the
 * booking's own transaction. Null when the booking has no invoice (nothing to renew).
 */
export async function reviseBookingInvoice(
  tx: Tx,
  studioId: string,
  bookingId: string,
  before: { orderPaise: number; paidPaise: number },
  after: { orderPaise: number; paidPaise: number },
): Promise<{ id: string; number: string } | null> {
  const link = await tx.bookingInvoice.findFirst({
    where: { studioId, bookingId, invoice: current },
    orderBy: [{ createdAt: 'desc' }, { invoice: { number: 'desc' } }],
    include: { invoice: { include: { items: { orderBy: { position: 'asc' } }, payments: { orderBy: { createdAt: 'asc' } } } } },
  })
  const prev = link?.invoice
  const item = prev?.items[0]
  if (!prev || !item) return null

  const studio = await tx.studio.findUniqueOrThrow({ where: { id: studioId }, select: { stateCode: true, gstin: true, taxEnabled: true } })
  const stateCode = studio.stateCode ?? prev.supplierState
  if (!stateCode) return null
  const supply = supplyTypeFor(stateCode, prev.placeOfSupply)
  const includes = invoiceIncludedGst(prev.total, before.orderPaise, item.gstRate, supplyTypeFor(prev.supplierState ?? stateCode, prev.placeOfSupply))
  const rate = bookingInvoiceRatePaise(after.orderPaise, item.gstRate, includes, supply)
  const totals = computeInvoiceTotals([{ qty: 1, ratePaise: rate, gstRate: item.gstRate }], stateCode, prev.placeOfSupply)

  const paid = revisedPaidPaise(prev.amountPaid, before.paidPaise, after.paidPaise, totals.totalPaise)
  // Payments recorded in Billing are carried over as they were; the rest is what the booking says was received.
  const own = prev.payments.filter((p) => p.reference !== BOOKING_PAYMENT_REF)
  const ownSum = own.reduce((s, p) => s + p.amount, 0)
  const kept = ownSum <= paid ? own : []
  const rest = paid - (ownSum <= paid ? ownSum : 0)
  const method = prev.payments.find((p) => p.reference === BOOKING_PAYMENT_REF)?.method ?? prev.payments.at(-1)?.method ?? 'UPI'

  const today = todayIST()
  const issueDate = toDate(today)
  const dueDate = toIso(prev.dueDate) >= today ? prev.dueDate : new Date(issueDate.getTime() + days(prev.issueDate, prev.dueDate) * 86_400_000)
  const fy = financialYearStart(today)
  const fullyPaid = totals.totalPaise > 0 && paid >= totals.totalPaise

  const seq = await nextSequence(tx, studioId, `INV-${fy}`, 1)
  const invoice = await tx.invoice.create({
    data: {
      studioId,
      number: formatInvoiceNumber(fy, seq),
      clientId: prev.clientId,
      eventId: prev.eventId,
      issueDate,
      dueDate,
      placeOfSupply: prev.placeOfSupply,
      supplierState: stateCode,
      supplierGstin: supplierGstinFor(studio),
      subtotal: totals.subtotalPaise,
      cgst: totals.cgstPaise,
      sgst: totals.sgstPaise,
      igst: totals.igstPaise,
      total: totals.totalPaise,
      amountPaid: paid,
      ...(fullyPaid ? { status: 'PAID' as const, paidAt: new Date() } : {}),
      notes: prev.notes,
      items: {
        create: [
          {
            position: 0,
            description: item.description,
            sac: item.sac,
            qty: 1,
            rate,
            gstRate: item.gstRate,
            taxable: totals.lines[0].taxablePaise,
            tax: totals.lines[0].cgstPaise + totals.lines[0].sgstPaise + totals.lines[0].igstPaise,
            total: totals.lines[0].totalPaise,
          },
        ],
      },
      payments: {
        create: [
          ...kept.map((p) => ({ amount: p.amount, method: p.method, paidOn: p.paidOn, reference: p.reference })),
          ...(rest > 0 ? [{ amount: rest, method, paidOn: issueDate, reference: BOOKING_PAYMENT_REF }] : []),
        ],
      },
    },
    select: { id: true, number: true },
  })
  await tx.bookingInvoice.create({ data: { studioId, bookingId, invoiceId: invoice.id } })
  return invoice
}
