import { useEffect, useId, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import type { UseFormRegisterReturn } from 'react-hook-form'
import { FieldShell } from './form'

/**
 * A text field that suggests matches as you type (ARIA combobox: ↑/↓ to move, Enter to pick, Esc to
 * close; touch friendly). Typing works exactly like a plain field: nothing is filled unless a
 * suggestion is picked. The caller fetches `items` for the text passed to `onQuery` (after a short pause).
 */
export function SuggestField<T>({
  id,
  label,
  required,
  error,
  hint,
  className,
  reg,
  inputProps,
  onQuery,
  items,
  listLabel,
  itemKey,
  renderItem,
  onPick,
  after,
}: {
  id: string
  label: string
  required?: boolean
  error?: string
  hint?: ReactNode
  className?: string
  /** react-hook-form's register(name). */
  reg: UseFormRegisterReturn
  inputProps?: InputHTMLAttributes<HTMLInputElement>
  onQuery: (text: string) => void
  items: T[]
  listLabel: string
  itemKey: (x: T) => string
  renderItem: (x: T) => ReactNode
  onPick: (x: T) => void
  /** Shown under the field (e.g. a "filled from" note). */
  after?: ReactNode
}) {
  const listId = useId()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  // Asks once typing pauses.
  useEffect(() => {
    const t = setTimeout(() => onQuery(text), 250)
    return () => clearTimeout(t)
  }, [text, onQuery])

  const shown = open && items.length > 0
  const pick = (x: T) => {
    setOpen(false)
    setActive(-1)
    onPick(x)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (a + 1) % items.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (a <= 0 ? items.length - 1 : a - 1))
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault()
      pick(items[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
      setActive(-1)
    }
  }

  return (
    <FieldShell label={label} htmlFor={id} required={required} error={error} hint={hint} className={['qt-name-field', className].filter(Boolean).join(' ')}>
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
          aria-required={required || undefined}
          autoComplete="off"
          {...inputProps}
          {...reg}
          onChange={(e) => {
            void reg.onChange(e)
            setText(e.target.value)
            setOpen(true)
            setActive(-1)
          }}
          onBlur={(e) => {
            void reg.onBlur(e)
            // Lets a tap on a suggestion land first.
            setTimeout(() => setOpen(false), 150)
          }}
          onKeyDown={onKeyDown}
        />
        <ul id={listId} role="listbox" aria-label={listLabel} className="qt-suggest" hidden={!shown}>
          {items.map((x, i) => (
            <li key={itemKey(x)} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(x)}>
              {renderItem(x)}
            </li>
          ))}
        </ul>
      </div>
      {after}
    </FieldShell>
  )
}
