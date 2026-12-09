import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BOOKING_PAY_STATUS_LABELS, bookingSchema, todayIST, type BookingDetailDto, type BookingDto, type BookingInput, type ReminderDto, type ReminderListDto } from '@weddyzone/shared'
import { quotationPrefill, type CqSuggestionDto, type QuotationPrefill, type QuotationSuggestionDto } from '@weddyzone/shared'
import { useState, type FormEvent } from 'react'
import { useWatch } from 'react-hook-form'
import { CqBookingNameField } from '../customerQuotations/CqBookingNameField'
import { useCqLive, useRefreshCq } from '../customerQuotations/cqApi'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate, formatMoney } from '../../utils/format'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState } from '../ui'
import { syncBookingAutoReminders, useDtLive } from '../defaultTemplates/dtApi'
import { BookingTeamSection } from '../team/TeamMessages'
import { QuotationNameField } from '../quotations/QuotationNameField'
import { linkQuotationBooking, useQuotationsLive } from '../quotations/quotationsApi'

/** Customer quotations: Create booking fills Add booking and links the saved booking to the quotation. */
export interface CustomerQuotationPrefill {
  id: string
  number: string
  customerName: string
  phone: string
  eventName: string
  location: string | null
  eventDate: string
  endDate: string | null
  /** The quotation's final price (after the offer), in rupees. */
  orderPrice: number
}
import { TeamMemberReminderForm, TeamRecipientPicker } from '../team/TeamReminder'
import { ReminderForm } from './ReminderForm'
import { RemindersTable } from './RemindersTable'
import { useBooking, useRefreshReminders } from './remindersApi'

const PAY_TONE = { UNPAID: 'pill-danger', PARTLY_PAID: 'pill-warning', PAID: 'pill-success' } as const
export const BookingStatusPill = ({ status }: { status: BookingDto['status'] }) => <span className={`pill ${PAY_TONE[status]}`}>{BOOKING_PAY_STATUS_LABELS[status]}</span>

const rupees = (paise: number) => String(paise / 100)

/** Record payment (amount + date): Due and Status update. */
function RecordPayment({ booking }: { booking: BookingDetailDto }) {
  const refresh = useRefreshReminders()
  const [amount, setAmount] = useState(booking.duePaise > 0 ? rupees(booking.duePaise) : '')
  const [paidOn, setPaidOn] = useState(todayIST())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const pay = useMutation({
    mutationFn: () => api.post<BookingDetailDto>(`/bookings/${booking.id}/payments`, { amount, paidOn }),
    onSuccess: async (b) => {
      await refresh()
      setErrors({})
      setAmount(b.duePaise > 0 ? rupees(b.duePaise) : '')
      toast.success(b.duePaise === 0 ? 'Payment recorded · fully paid' : `Payment recorded · ${formatMoney(b.duePaise)} due`)
    },
    onError: (e) => {
      if (isApiError(e) && e.fields) setErrors(e.fields)
      toastError(e)
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    pay.mutate()
  }
  return (
    <section className="rm-pay" aria-labelledby="rm-pay-title">
      <h3 id="rm-pay-title">Payments</h3>
      <ul className="rm-pay-list">
        {booking.payments.length === 0 && <li className="muted">No payments yet.</li>}
        {booking.payments.map((p) => (
          <li key={p.id}>
            <span>
              {formatDate(p.paidOn)}
              {p.isAdvance && <span className="rm-sub">Advance</span>}
            </span>
            <strong>{formatMoney(p.amountPaise)}</strong>
          </li>
        ))}
      </ul>
      <p className="rm-pay-due">
        Due <strong data-testid="booking-due">{formatMoney(booking.duePaise)}</strong> <BookingStatusPill status={booking.status} />
      </p>
      {booking.duePaise > 0 && (
        <form className="rm-pay-form" onSubmit={submit} noValidate>
          <FieldShell label="Amount (₹)" htmlFor="pay-amount" error={errors.amount}>
            <input id="pay-amount" type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FieldShell>
          <FieldShell label="Date" htmlFor="pay-date" error={errors.paidOn}>
            <input id="pay-date" type="date" value={paidOn} max={todayIST()} onChange={(e) => setPaidOn(e.target.value)} />
          </FieldShell>
          <SubmitButton busy={pay.isPending} icon="cash-coin" className="btn btn-ghost">
            Record payment
          </SubmitButton>
        </form>
      )}
    </section>
  )
}

function BookingForm({
  booking,
  onClose,
  prefill,
  customerQuotation,
  onCreated,
}: {
  booking: BookingDetailDto | null
  onClose: () => void
  prefill?: QuotationPrefill
  customerQuotation?: CustomerQuotationPrefill
  /** A new booking was saved (not called for edits). */
  onCreated?: (b: BookingDetailDto) => void
}) {
  const refresh = useRefreshReminders()
  const dtLive = useDtLive()
  // Quotations on: Add booking can be filled from a customer's quotation response (only when the studio confirms).
  const quotesLive = useQuotationsLive() && !booking
  // Customer quotations on: the Customer name suggests the studio's customer quotations instead (and Create booking fills from one).
  const cqLive = useCqLive() && !booking
  const refreshCq = useRefreshCq()
  const qc = useQueryClient()
  const [linked, setLinked] = useState<{ id: string; name: string } | null>(prefill && !booking ? { id: prefill.responseId, name: prefill.customerName } : null)
  const [linkedCq, setLinkedCq] = useState<{ id: string; number: string; name: string } | null>(customerQuotation && !booking ? { id: customerQuotation.id, number: customerQuotation.number, name: customerQuotation.customerName } : null)
  const form = useZodForm(bookingSchema, {
    defaultValues: booking
      ? {
          customerName: booking.customerName,
          phone: booking.phone.replace(/^\+91/, ''),
          eventName: booking.eventName,
          location: booking.location ?? '',
          eventDate: booking.eventDate,
          endDate: booking.endDate ?? '',
          orderPrice: rupees(booking.orderPricePaise) as unknown as number,
          advance: rupees(booking.advancePaise) as unknown as number,
        }
      : customerQuotation
        ? ({
            customerName: customerQuotation.customerName,
            phone: customerQuotation.phone,
            eventName: customerQuotation.eventName,
            location: customerQuotation.location ?? '',
            eventDate: customerQuotation.eventDate,
            endDate: customerQuotation.endDate ?? '',
            orderPrice: String(customerQuotation.orderPrice) as unknown as number,
            advance: '' as unknown as number,
          } satisfies BookingInput)
        : prefill
          ? ({
              customerName: prefill.customerName,
              phone: prefill.phone,
              eventName: prefill.eventName,
              location: '',
              eventDate: prefill.eventDate,
              endDate: '',
              orderPrice: String(prefill.orderPrice) as unknown as number,
              advance: '' as unknown as number,
            } satisfies BookingInput)
          : ({ customerName: '', phone: '', eventName: '', location: '', eventDate: '', endDate: '', orderPrice: '' as unknown as number, advance: '' as unknown as number } satisfies BookingInput),
  })
  const eventDate = useWatch({ control: form.control, name: 'eventDate' })
  /** Yes to "Fill details from this quotation?": the customer, event, location, dates and its final price (advance stays empty). */
  const fillFromCq = (s: CqSuggestionDto) => {
    const opts = { shouldDirty: true, shouldValidate: true } as const
    form.setValue('customerName', s.customerName, opts)
    form.setValue('phone', s.phone.replace(/^\+91/, ''), opts)
    form.setValue('eventName', s.event, opts)
    form.setValue('location', s.location ?? '', opts)
    form.setValue('eventDate', s.eventDate, opts)
    form.setValue('endDate', s.endDate ?? '', opts)
    form.setValue('orderPrice', String(s.finalPricePaise / 100) as unknown as number, opts)
    setLinkedCq({ id: s.id, number: s.number, name: s.customerName })
  }
  const fillFrom = (s: QuotationSuggestionDto) => {
    const v = quotationPrefill(s)
    const opts = { shouldDirty: true, shouldValidate: true } as const
    form.setValue('customerName', v.customerName, opts)
    form.setValue('phone', v.phone, opts)
    form.setValue('eventName', v.eventName, opts)
    form.setValue('eventDate', v.eventDate, opts)
    form.setValue('orderPrice', String(v.orderPrice) as unknown as number, opts)
    setLinked({ id: v.responseId, name: v.customerName })
  }
  const save = useMutation({
    mutationFn: (v: unknown) => (booking ? api.patch<BookingDetailDto>(`/bookings/${booking.id}`, v) : api.post<BookingDetailDto>('/bookings', v)),
    onSuccess: async (b) => {
      // Default templates on: the booking's automatic reminders are made (or moved) right away.
      await syncBookingAutoReminders(dtLive, b.id)
      // Filled from a quotation response: link it (the response becomes Booked). The booking is saved either way.
      if (!booking && linked) await linkQuotationBooking(linked.id, b.id).catch(() => toast.warning('Booking added, but it could not be linked to the quotation response'))
      // Filled from a customer quotation: link it (it becomes Accepted, shown as Booked). The booking is saved either way.
      if (!booking && linkedCq) {
        await api.post(`/customer-quotations/${linkedCq.id}/link`, { bookingId: b.id }).catch(() => toast.warning('Booking added, but it could not be linked to the quotation'))
        await refreshCq()
      }
      await refresh()
      // The price or advance changed: the booking's invoice has a new version.
      if (b.newInvoice) await Promise.all(['invoices', 'invoices-summary', 'invoice'].map((key) => qc.invalidateQueries({ queryKey: [key] })))
      toast.success(booking ? (b.newInvoice ? `Booking saved · new invoice ${b.newInvoice.number} made` : 'Booking saved') : `Booking added for ${b.customerName}`)
      onClose()
      if (!booking) onCreated?.(b)
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)
  return (
    <Modal
      open
      onClose={close}
      title={booking ? 'Edit booking' : 'Add booking'}
      icon="calendar-plus"
      size="lg"
      busy={save.isPending}
      className="rm-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="rm-booking-form" icon="check2">
            {booking ? 'Save booking' : 'Add booking'}
          </SubmitButton>
        </>
      }
    >
      <form id="rm-booking-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="booking-form">
        <div className="form-grid">
          {cqLive ? (
            <CqBookingNameField form={form} linked={linkedCq} onFill={fillFromCq} onUnlink={() => setLinkedCq(null)} />
          ) : quotesLive ? (
            <QuotationNameField form={form} linked={linked?.name ?? null} onFill={fillFrom} onUnlink={() => setLinked(null)} />
          ) : (
            <TextField form={form} name="customerName" label="Customer name" required maxLength={80} idPrefix="bk" autoComplete="off" />
          )}
          <TextField form={form} name="phone" label="Customer phone (WhatsApp)" required type="tel" inputMode="tel" placeholder="98765 43210" idPrefix="bk" hint="10-digit Indian mobile number" />
          <TextField form={form} name="eventName" label="Event name" required maxLength={80} idPrefix="bk" placeholder="e.g. Wedding" />
          <TextField form={form} name="location" label="Event location" maxLength={200} idPrefix="bk" hint="Optional" />
          <TextField form={form} name="eventDate" label="Event date" required type="date" idPrefix="bk" />
          <TextField form={form} name="endDate" label="End date" type="date" min={eventDate ? String(eventDate) : undefined} idPrefix="bk" hint="Optional. On or after the event date." />
          <TextField form={form} name="orderPrice" label="Order price (₹)" required type="number" inputMode="decimal" min={0} step="0.01" idPrefix="bk" />
          <TextField form={form} name="advance" label="Advance paid (₹)" type="number" inputMode="decimal" min={0} step="0.01" idPrefix="bk" hint="Optional. Can't be more than the order price." />
        </div>
      </form>
      {booking && <RecordPayment booking={booking} />}
    </Modal>
  )
}

/** Add booking (no id) or Edit booking with Record payment (loads the booking first). */
export function BookingFormModal({
  bookingId,
  onClose,
  quotationPrefill: prefill,
  customerQuotation,
  onCreated,
}: {
  bookingId: string | null
  onClose: () => void
  quotationPrefill?: QuotationPrefill
  customerQuotation?: CustomerQuotationPrefill
  /** Add booking only: called once the new booking is saved. */
  onCreated?: (b: BookingDetailDto) => void
}) {
  const detail = useBooking(bookingId)
  if (!bookingId) return <BookingForm booking={null} onClose={onClose} prefill={prefill} customerQuotation={customerQuotation} onCreated={onCreated} />
  if (detail.isPending || detail.isError)
    return (
      <Modal open onClose={onClose} title="Edit booking" icon="calendar-plus" size="lg" className="rm-modal">
        {detail.isError ? <ErrorState error={detail.error} onRetry={() => detail.refetch()} /> : <CardSkeleton rows={5} />}
      </Modal>
    )
  return <BookingForm key={detail.data.id} booking={detail.data} onClose={onClose} />
}

/** A booking's reminders, with "+ Add reminder" (and Edit for a scheduled one) below. `startAdding`: open with the form (the tab's Add reminder). */
export function BookingRemindersModal({ booking, onClose, teamAssigned = false, startAdding = false }: { booking: BookingDto; onClose: () => void; teamAssigned?: boolean; startAdding?: boolean }) {
  const list = useQuery({ queryKey: ['reminders', 'booking-reminders', booking.id], queryFn: () => api.get<ReminderListDto>(`/bookings/${booking.id}/reminders`) })
  const [form, setForm] = useState<'new' | ReminderDto | null>(startAdding ? 'new' : null)
  /** Assign team on: who a new reminder goes to ("customer", or a team member's staff id). */
  const [sendTo, setSendTo] = useState('customer')
  const closeForm = () => {
    setForm(null)
    setSendTo('customer')
  }
  const rows = list.data?.reminders ?? []
  return (
    <Modal open onClose={onClose} title={`Reminders · ${booking.customerName}`} subtitle={`${booking.eventName} on ${formatDate(booking.eventDate)} · Due ${formatMoney(booking.duePaise)}`} icon="bell" size="xl" className="rm-modal">
      {list.isPending ? (
        <CardSkeleton rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="muted rm-empty-line">No reminders yet for this booking.</p>
      ) : (
        <RemindersTable type="CUSTOMER" rows={rows} onEdit={(r) => setForm(r)} />
      )}
      <BookingTeamSection booking={booking} assigned={teamAssigned} />
      {list.data &&
        (form ? (
          <section className="rm-form-card" aria-label={form === 'new' ? 'Add reminder' : 'Edit reminder'}>
            <h3>{form === 'new' ? 'Add reminder' : 'Edit reminder'}</h3>
            {form === 'new' && <TeamRecipientPicker booking={booking} assigned={teamAssigned} value={sendTo} onChange={setSendTo} />}
            {form === 'new' && sendTo !== 'customer' ? (
              <TeamMemberReminderForm staffId={sendTo} booking={booking} onDone={closeForm} />
            ) : (
              <ReminderForm
                key={form === 'new' ? 'new' : form.id}
                type="CUSTOMER"
                createUrl={`/bookings/${booking.id}/reminders`}
                values={list.data.values}
                editing={form === 'new' ? null : form}
                bookingDuePaise={booking.duePaise}
                eventDate={booking.eventDate}
                bookingDate={booking.bookingDate}
                onDone={() => setForm(null)}
                onCancel={() => setForm(null)}
              />
            )}
          </section>
        ) : (
          <button className="btn btn-primary rm-add-reminder" onClick={() => setForm('new')}>
            <i className="bi bi-plus-lg" /> Add reminder
          </button>
        ))}
    </Modal>
  )
}
