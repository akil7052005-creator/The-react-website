import { formatINR, type BookingInput, type BookingOutput, type QuotationSuggestionDto } from '@weddyzone/shared'
import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { formatDate } from '../../utils/format'
import { FieldShell } from '../form/form'
import { useConfirm } from '../Modal'
import { phoneLabel, useQuotationSuggestions } from './quotationsApi'

type BookingForm = UseFormReturn<BookingInput, unknown, BookingOutput>

/**
 * Add booking's Customer name with quotation suggestions (combobox). Typing works exactly like the
 * plain field; nothing is filled unless the studio picks a suggestion and confirms.
 */
export function QuotationNameField({ form, linked, onFill, onUnlink }: { form: BookingForm; linked: string | null; onFill: (s: QuotationSuggestionDto) => void; onUnlink: () => void }) {
  const id = 'bk-customerName'
  const listId = useId()
  const confirm = useConfirm()
  const reg = form.register('customerName')
  const error = form.formState.errors.customerName?.message as string | undefined
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  // Asks once typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setQuery(text), 250)
    return () => clearTimeout(t)
  }, [text])
  const s = useQuotationSuggestions(query, open)
  const list = open && query.trim().length >= 2 ? (s.data ?? []) : []
  const shown = list.length > 0

  const pick = async (x: QuotationSuggestionDto) => {
    setOpen(false)
    setActive(-1)
    const yes = await confirm({
      title: 'Fill details from this quotation?',
      message: `${x.name} · ${phoneLabel(x.phone)} — ${x.event} on ${formatDate(x.eventDate)}, ${formatINR(x.finalPricePaise)}. Name, phone, event, event date and order price are filled; you can change them before saving.`,
      confirmLabel: 'Yes, fill',
      cancelLabel: 'No',
      icon: 'file-earmark-text',
    })
    if (yes) onFill(x)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (a + 1) % list.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (a <= 0 ? list.length - 1 : a - 1))
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      void pick(list[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      setActive(-1)
    }
  }

  return (
    <FieldShell label="Customer name" htmlFor={id} required error={error} hint={linked ? undefined : 'Type 2+ letters to see customers from your quotations.'} className="qt-name-field">
      <div className="qt-combo">
        <input
          id={id}
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          aria-required
          maxLength={80}
          autoComplete="off"
          {...reg}
          onChange={(e) => {
            void reg.onChange(e)
            setText(e.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onBlur={(e) => {
            void reg.onBlur(e)
            // Lets a click on a suggestion land first.
            setTimeout(() => setOpen(false), 150)
          }}
          onKeyDown={onKeyDown}
        />
        <ul id={listId} role="listbox" aria-label="Customers from quotations" className="qt-suggest" hidden={!shown}>
          {list.map((x, i) => (
            <li
              key={x.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : ''}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => void pick(x)}
            >
              <strong>
                {x.name} · {phoneLabel(x.phone)}
              </strong>
              <span>
                {x.event} · {formatDate(x.eventDate)} · {x.location}
              </span>
            </li>
          ))}
        </ul>
      </div>
      {linked && (
        <p className="field-hint qt-linked" data-testid="qt-linked">
          <i className="bi bi-link-45deg" /> Filled from {linked}’s quotation. Saving marks it Booked.{' '}
          <button type="button" className="link" onClick={onUnlink}>
            Don’t link
          </button>
        </p>
      )}
    </FieldShell>
  )
}
