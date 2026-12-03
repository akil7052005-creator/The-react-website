import { useQuery } from '@tanstack/react-query'
import type { BookingInvoiceDto } from '@weddyzone/shared'
import { api } from '../../lib/api'

/**
 * Which of these bookings have an invoice (the bookings table's Invoice column). The key starts with
 * 'invoices', so cancelling or paying an invoice anywhere reloads it too.
 */
export function useBookingInvoices(bookingIds: string[]) {
  const q = useQuery({
    queryKey: ['invoices', 'by-booking', bookingIds],
    queryFn: () => api.get<BookingInvoiceDto[]>('/booking-invoices', { ids: bookingIds.join(',') }),
    enabled: bookingIds.length > 0,
  })
  return { ready: q.isSuccess, byBooking: new Map((q.data ?? []).map((i) => [i.bookingId, i])) }
}
