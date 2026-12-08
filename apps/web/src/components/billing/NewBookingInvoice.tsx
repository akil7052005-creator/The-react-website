import { useQueryClient } from '@tanstack/react-query'
import type { BookingDto, InvoiceDto } from '@weddyzone/shared'
import { useState } from 'react'
import { useMe } from '../../auth/AuthProvider'
import { BookingInvoiceModal } from './BookingInvoiceModal'
import { makeFirstInvoice } from './firstBookingInvoice'
import { InvoiceDetailModal, RecordPaymentModal, refreshInvoices } from './InvoiceDialogs'

/**
 * After a new booking is saved (Add booking on the Bookings page, or Create booking on a quotation): its first
 * invoice is made at once and shown once, ready to send. When it can't be made by itself (the studio's state
 * isn't set yet, or the server refused it), the Create invoice form opens instead, so the studio sees why and
 * can make it there. `show` is called with the saved booking; `modals` is rendered by the page.
 */
export function useNewBookingInvoice() {
  const { studio } = useMe()
  const qc = useQueryClient()
  const [fresh, setFresh] = useState<string | null>(null)
  const [manual, setManual] = useState<BookingDto | null>(null)
  const [paying, setPaying] = useState<InvoiceDto | null>(null)

  const show = async (b: BookingDto) => {
    // Nothing to invoice.
    if (!(b.orderPricePaise > 0)) return
    const inv = await makeFirstInvoice(b, studio.stateCode)
    if (!inv) {
      setManual(b)
      return
    }
    refreshInvoices(qc)
    setFresh(inv.id)
  }

  const modals = (
    <>
      {manual && (
        <BookingInvoiceModal
          booking={manual}
          onClose={() => setManual(null)}
          onCreated={(id) => {
            setManual(null)
            setFresh(id)
          }}
        />
      )}
      <InvoiceDetailModal id={fresh} onClose={() => setFresh(null)} onPay={setPaying} fresh />
      <RecordPaymentModal invoice={paying} onClose={() => setPaying(null)} />
    </>
  )
  return { show, modals }
}
