import { formatINR, type BookingInput, type BookingOutput, type CqSuggestionDto } from '@weddyzone/shared'
import { useCallback, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { formatDate } from '../../utils/format'
import { SuggestField } from '../form/SuggestField'
import { useConfirm } from '../Modal'
import { useCqBookingSuggestions } from './cqApi'

type BookingForm = UseFormReturn<BookingInput, unknown, BookingOutput>

const phoneText = (p: string) => p.replace(/^\+91/, '')

/**
 * Add booking's Customer name with the studio's customer quotations as suggestions (Draft, Sent and
 * Accepted ones without a booking). Picking one asks "Fill details from this quotation?"; nothing is
 * filled on No, and with no match the field is a plain text field.
 */
export function CqBookingNameField({ form, linked, onFill, onUnlink }: { form: BookingForm; linked: { number: string; name: string } | null; onFill: (s: CqSuggestionDto) => void; onUnlink: () => void }) {
  const confirm = useConfirm()
  const [q, setQ] = useState('')
  const onQuery = useCallback((t: string) => setQ(t.trim()), [])
  const s = useCqBookingSuggestions(q, true)
  const items = q.length >= 2 ? (s.data ?? []) : []
  const error = form.formState.errors.customerName?.message as string | undefined

  const pick = async (x: CqSuggestionDto) => {
    const yes = await confirm({
      title: 'Fill details from this quotation?',
      message: `${x.number} · ${x.customerName} · ${phoneText(x.phone)} — ${x.event} on ${formatDate(x.eventDate)}, ${formatINR(x.finalPricePaise)}. Name, phone, event, location, dates and the order price (the quotation's final price) are filled; you can change them before saving.`,
      confirmLabel: 'Yes, fill',
      cancelLabel: 'No',
      icon: 'file-earmark-text',
    })
    if (yes) onFill(x)
  }

  return (
    <SuggestField<CqSuggestionDto>
      id="bk-customerName"
      label="Customer name"
      required
      error={error}
      hint={linked ? undefined : 'Type 2+ letters to see customers from your quotations.'}
      reg={form.register('customerName')}
      inputProps={{ maxLength: 80 }}
      onQuery={onQuery}
      items={items}
      listLabel="Customers from quotations"
      itemKey={(x) => x.id}
      onPick={(x) => void pick(x)}
      renderItem={(x) => (
        <>
          <strong>
            {x.customerName} · {phoneText(x.phone)}
          </strong>
          <span>
            {x.number} · {x.event} · {formatDate(x.eventDate)} · {formatINR(x.finalPricePaise)}
          </span>
        </>
      )}
      after={
        linked && (
          <p className="field-hint qt-linked" data-testid="cq-booking-linked">
            <i className="bi bi-link-45deg" /> Filled from {linked.number} ({linked.name}). Saving links it and marks it Accepted.{' '}
            <button type="button" className="link" onClick={onUnlink}>
              Don’t link
            </button>
          </p>
        )
      }
    />
  )
}
