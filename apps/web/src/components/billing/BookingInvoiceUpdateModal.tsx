import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  bookingInvoicePaymentSchema,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  todayIST,
  toPaise,
  type BookingDto,
  type BookingInvoiceDto,
  type InvoiceDetailDto,
} from '@weddyzone/shared'
import { useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { formatMoney } from '../../utils/format'
import { applyApiErrors, SelectField, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState } from '../ui'
import { refreshInvoices } from './InvoiceDialogs'

const methodOptions = PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))

/**
 * "Update" on a booking's invoice: money received since it was made. Saving adds it to Payments received and
 * makes the next invoice; the invoice shown now stays as it was.
 */
export function BookingInvoiceUpdateModal({ booking, invoice, onClose, onUpdated }: { booking: BookingDto; invoice: BookingInvoiceDto; onClose: () => void; onUpdated: (invoiceId: string) => void }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['invoice', invoice.invoiceId], queryFn: () => api.get<InvoiceDetailDto>(`/invoices/${invoice.invoiceId}`) })
  const form = useZodForm(bookingInvoicePaymentSchema, { defaultValues: { amount: '', paidOn: todayIST(), method: 'UPI' } })
  const [amount] = useWatch({ control: form.control, name: ['amount'] })

  const save = useMutation({
    mutationFn: (body: object) => api.post<InvoiceDetailDto>(`/booking-invoices/${booking.id}/payments`, body),
    onSuccess: (inv) => {
      toast.success(`Invoice ${inv.number} made · ${formatMoney(inv.balancePaise)} still due`)
      refreshInvoices(qc)
      // Every open copy of this booking's invoices is out of date now (the earlier one is "replaced").
      void qc.invalidateQueries({ queryKey: ['invoice'] })
      // The booking's paid amount and balance changed too.
      void qc.invalidateQueries({ queryKey: ['reminders'] })
      onUpdated(inv.id)
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)

  const inv = q.data
  const added = Number(amount) > 0 ? toPaise(Number(amount)) : 0
  const paidAfter = inv ? inv.amountPaidPaise + added : 0
  const balanceAfter = inv ? Math.max(0, inv.totalPaise - paidAfter) : 0

  return (
    <Modal
      open
      onClose={close}
      title={`Update invoice · ${invoice.number}`}
      subtitle={`${booking.customerName} · ${booking.phone}`}
      icon="cash-coin"
      size="sm"
      busy={save.isPending}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="booking-invoice-update-form" icon="check2" disabled={!inv}>
            Update invoice
          </SubmitButton>
        </>
      }
    >
      {q.isPending ? (
        <CardSkeleton rows={4} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <form id="booking-invoice-update-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate data-testid="booking-invoice-update-form">
          <div className="stack" style={{ gap: 14 }}>
            <dl className="invoice-totals" data-testid="booking-invoice-update-now">
              <div>
                <dt>Order price</dt>
                <dd>{formatMoney(booking.orderPricePaise)}</dd>
              </div>
              <div>
                <dt>Paid so far</dt>
                <dd>{formatMoney(inv!.amountPaidPaise)}</dd>
              </div>
              <div className="grand">
                <dt>Balance due</dt>
                <dd>{formatMoney(inv!.balancePaise)}</dd>
              </div>
            </dl>
            <TextField form={form} name="amount" label="Amount received (₹)" type="number" inputMode="decimal" step="0.01" min={0} required hint={`At most ${formatMoney(inv!.balancePaise)} (the balance due)`} />
            <TextField form={form} name="paidOn" label="Date" type="date" required max={todayIST()} />
            <SelectField form={form} name="method" label="Payment mode" required options={methodOptions} />
            {added > 0 && (
              <p className="field-hint" aria-live="polite" data-testid="booking-invoice-update-after">
                After this: paid {formatMoney(paidAfter)} · balance due {formatMoney(balanceAfter)}
              </p>
            )}
            <p className="field-hint">
              This makes a new invoice with the next number. {invoice.number} stays as it is, and you can still open it from the invoice’s versions.
            </p>
          </div>
        </form>
      )}
    </Modal>
  )
}
