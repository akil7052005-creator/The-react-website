import { bookingInvoiceDescription, bookingInvoiceRatePaise, computeLine, DEFAULT_SAC, todayIST, type BookingDto, type BookingInvoiceInput, type InvoiceDetailDto, type InvoiceDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { invoiceFileName, renderInvoicePdf } from './invoicePdf'

// A new booking's first invoice, made right after Add booking saves it, so it can be sent at once. It is the
// invoice the bookings table's "Create" would make with its form left as it opens: keep these values in step
// with BookingInvoiceModal's defaults.

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The Create invoice form's starting values for this booking; null when no valid invoice can be made from it. */
export function firstInvoiceBody(b: BookingDto, stateCode: string | null | undefined, today = todayIST()): BookingInvoiceInput | null {
  if (!stateCode || !(b.orderPricePaise > 0)) return null
  // With GST inside the price, the invoice total can come out a paisa under it (₹1,050 → ₹1,049.99): what was
  // received is never recorded as more than the total, or a fully paid booking's invoice would be refused.
  const total = computeLine({ qty: 1, ratePaise: bookingInvoiceRatePaise(b.orderPricePaise, 18, true, 'INTRA'), gstRate: 18 }, 'INTRA').totalPaise
  const received = Math.min(b.paidPaise, b.orderPricePaise, total)
  return {
    bookingId: b.id,
    issueDate: today,
    dueDate: addDays(today, 15),
    placeOfSupply: stateCode as BookingInvoiceInput['placeOfSupply'],
    description: bookingInvoiceDescription(b),
    sac: DEFAULT_SAC,
    amount: b.orderPricePaise / 100,
    gstRate: 18,
    priceIncludesGst: true,
    ...(received > 0 ? { received: received / 100, receivedMethod: 'UPI' as const } : {}),
    notes: '',
  }
}

/** Makes the booking's first invoice; null when it can't be made (the booking stays saved either way). */
export async function makeFirstInvoice(b: BookingDto, stateCode: string | null | undefined): Promise<InvoiceDto | null> {
  const body = firstInvoiceBody(b, stateCode)
  if (!body) return null
  try {
    return await api.post<InvoiceDto>('/booking-invoices', body)
  } catch {
    return null
  }
}

/** Saves the invoice as a PDF file (the same PDF that is attached on WhatsApp). */
export async function downloadInvoicePdf(inv: InvoiceDetailDto) {
  const blob = await renderInvoicePdf(inv)
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: invoiceFileName(inv.number) })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
