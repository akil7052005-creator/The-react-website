import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  bookingInvoiceDescription,
  bookingInvoiceRatePaise,
  bookingInvoiceSchema,
  computeLine,
  DEFAULT_SAC,
  GST_RATES,
  INDIAN_STATES,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  stateName,
  supplyTypeFor,
  todayIST,
  toPaise,
  type BookingDto,
  type BookingInvoiceInput,
  type InvoiceDto,
} from '@weddyzone/shared'
import { useWatch } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMe } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { formatMoney } from '../../utils/format'
import { applyApiErrors, SelectField, SubmitButton, TextAreaField, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { refreshInvoices } from './InvoiceDialogs'
import { useShowTaxLines } from './useTaxLines'

const stateOptions = INDIAN_STATES.map((s) => ({ value: s.code, label: s.name, sub: `GST code ${s.code}` }))
const gstOptions = GST_RATES.map((r) => ({ value: r, label: r === 0 ? 'No GST' : `${r}%` }))
const methodOptions = PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Create invoice from a booking: the customer and price come from the booking; the studio picks the GST and,
 * if something was already received, it is recorded on the invoice. It is a normal invoice in Billing.
 */
export function BookingInvoiceModal({ booking, onClose, onCreated }: { booking: BookingDto; onClose: () => void; onCreated: (invoiceId: string) => void }) {
  const { studio } = useMe()
  const qc = useQueryClient()
  // Settings → Billing & tax. Tax off: the form shows only the total, like the invoice the customer gets.
  const showTax = useShowTaxLines()
  const today = todayIST()
  const received = booking.paidPaise > 0
  const form = useZodForm(bookingInvoiceSchema, {
    defaultValues: {
      bookingId: booking.id,
      issueDate: today,
      dueDate: addDays(today, 15),
      placeOfSupply: (studio.stateCode ?? '') as BookingInvoiceInput['placeOfSupply'],
      description: bookingInvoiceDescription(booking),
      sac: DEFAULT_SAC,
      amount: booking.orderPricePaise / 100,
      gstRate: 18,
      priceIncludesGst: true,
      received: received ? booking.paidPaise / 100 : '',
      receivedMethod: 'UPI',
      notes: '',
    },
  })
  const [amount, gstRate, includes, pos, got] = useWatch({ control: form.control, name: ['amount', 'gstRate', 'priceIncludesGst', 'placeOfSupply', 'received'] })

  // Live totals with the same maths the API uses.
  const gst = Number(gstRate) || 0
  const supply = supplyTypeFor(studio.stateCode, String(pos || studio.stateCode || ''))
  const amountPaise = Number(amount) > 0 ? toPaise(Number(amount)) : 0
  const line = computeLine({ qty: 1, ratePaise: bookingInvoiceRatePaise(amountPaise, gst, Boolean(includes), supply), gstRate: gst }, supply)
  const gotPaise = Number(got) > 0 ? toPaise(Number(got)) : 0

  const create = useMutation({
    mutationFn: (body: object) => api.post<InvoiceDto>('/booking-invoices', body),
    onSuccess: (inv) => {
      toast.success(`Invoice ${inv.number} created`)
      refreshInvoices(qc)
      onCreated(inv.id)
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)
  const missingState = !studio.stateCode

  return (
    <Modal
      open
      onClose={close}
      title="Create invoice"
      subtitle={`${booking.customerName} · ${booking.phone}`}
      icon="receipt"
      size="lg"
      busy={create.isPending}
      footer={
        <>
          <span className="invoice-foot-total">
            Total <strong>{formatMoney(line.totalPaise)}</strong>
          </span>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={create.isPending}>
            Cancel
          </button>
          <SubmitButton busy={create.isPending} form="booking-invoice-form" icon="check2" disabled={missingState}>
            Create invoice
          </SubmitButton>
        </>
      }
    >
      {missingState && (
        <p className="notice danger" style={{ marginBottom: 16 }}>
          <i className="bi bi-exclamation-triangle" />
          <span>
            Add your studio's state in <Link to="/profile" className="link">My Profile</Link> first — it decides whether the invoice uses CGST + SGST or IGST.
          </span>
        </p>
      )}
      <form id="booking-invoice-form" onSubmit={form.handleSubmit((v) => create.mutate(v))} noValidate data-testid="booking-invoice-form">
        <div className="form-grid">
          <TextField form={form} name="description" label="Description" required full maxLength={200} />
          <TextField form={form} name="amount" label="Booking price (₹)" type="number" inputMode="decimal" min={0} step="0.01" required />
          <SelectField form={form} name="gstRate" label="GST" required options={gstOptions} />
          {gst > 0 && (
            <label className="rm-check field full">
              <input type="checkbox" {...form.register('priceIncludesGst')} />
              <span>The price already includes GST</span>
            </label>
          )}
          <SelectField form={form} name="placeOfSupply" label="Place of supply" required options={stateOptions} />
          <TextField form={form} name="sac" label="SAC" required inputMode="numeric" />
          <TextField form={form} name="issueDate" label="Issue date" type="date" required />
          <TextField form={form} name="dueDate" label="Due date" type="date" required />
          {received && (
            <>
              <TextField form={form} name="received" label="Already received (₹)" type="number" inputMode="decimal" min={0} step="0.01" hint="Shown as paid on the invoice. An invoice with a payment can’t be cancelled; empty it to leave it out." />
              <SelectField form={form} name="receivedMethod" label="Received by" options={methodOptions} />
            </>
          )}
          <TextAreaField form={form} name="notes" label="Notes on invoice" maxLength={1000} rows={2} placeholder="Bank / UPI details, terms…" />
        </div>

        <dl className="invoice-totals" aria-live="polite" data-testid="booking-invoice-totals">
          {showTax && (
            <>
              <div>
                <dt>Taxable value</dt>
                <dd>{formatMoney(line.taxablePaise)}</dd>
              </div>
              {supply === 'INTRA' ? (
                <>
                  <div>
                    <dt>CGST</dt>
                    <dd>{formatMoney(line.cgstPaise)}</dd>
                  </div>
                  <div>
                    <dt>SGST</dt>
                    <dd>{formatMoney(line.sgstPaise)}</dd>
                  </div>
                </>
              ) : (
                <div>
                  <dt>IGST{pos ? ` (${stateName(String(pos))})` : ''}</dt>
                  <dd>{formatMoney(line.igstPaise)}</dd>
                </div>
              )}
            </>
          )}
          <div className="grand">
            <dt>{showTax ? 'Total (incl. GST)' : 'Total'}</dt>
            <dd data-testid="booking-invoice-total">{formatMoney(line.totalPaise)}</dd>
          </div>
          {gotPaise > 0 && (
            <>
              <div>
                <dt>Received</dt>
                <dd>{formatMoney(gotPaise)}</dd>
              </div>
              <div>
                <dt>Balance</dt>
                <dd data-testid="booking-invoice-balance">{formatMoney(Math.max(0, line.totalPaise - gotPaise))}</dd>
              </div>
            </>
          )}
        </dl>
      </form>
    </Modal>
  )
}
