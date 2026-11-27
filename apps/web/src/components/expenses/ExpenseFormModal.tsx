import { useMutation } from '@tanstack/react-query'
import {
  EXPENSE_ATTACHMENT_MAX_MB,
  EXPENSE_ITEMS_MAX,
  EXPENSE_NOTE_MAX,
  EXPENSE_PAYMENT_MODE_LABELS,
  EXPENSE_PAYMENT_MODES,
  EXPENSE_STATUS_LABELS,
  EXPENSE_STATUSES,
  expenseEntrySchema,
  toPaise,
  todayIST,
  type ClientRef,
  type ExpenseAttachmentDto,
  type ExpenseEntryDetailDto,
} from '@weddyzone/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFieldArray, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { api, isApiError } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { formatDate, formatMoney } from '../../utils/format'
import { ClientSelectField } from '../ClientSelect'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { Skeleton } from '../ui'
import { useCreateCategory } from './CategoryModal'
import { useCustomerEvents, useExpenseCategories, useExpenseEntry, useRefreshExpenses } from './expensesApi'

const NEW = '__new__'
const MB = 1024 * 1024
const emptyRow = () => ({ categoryId: '', amount: '' as unknown as number, note: '' })

/** "+ Add new category…" in a row: a small box under that row; the new category is selected in it. */
function InlineCategory({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const create = useCreateCategory((c) => {
    toast.success(`${c.name} added`)
    onDone(c.id)
  })
  const save = () => {
    setError(null)
    if (!name.trim()) return setError('Category name is required')
    create.mutate(name, { onError: (e) => setError(isApiError(e) ? (e.fields?.name ?? e.message) : 'Could not add the category') })
  }
  return (
    <div className="ex-inline-cat">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          }
        }}
        placeholder="New category name"
        aria-label="New category name"
        maxLength={60}
        autoFocus
      />
      <button type="button" className="btn btn-sm btn-primary" onClick={save} disabled={create.isPending}>
        Add
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>
        Cancel
      </button>
      {error && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {error}
        </p>
      )}
    </div>
  )
}

/**
 * Add expenses (or Edit, with `editId`): customer, event and date for the whole entry; any number of
 * Category / Amount / Note rows (kept in the order added); payment mode, status and bills. The
 * server works out every total again.
 */
export function ExpenseFormModal({ open, onClose, customer, editId }: { open: boolean; onClose: () => void; customer?: ClientRef | null; editId?: string | null }) {
  const editing = useExpenseEntry(editId ?? null)
  if (editId && !editing.data) {
    return (
      <Modal open={open} onClose={onClose} title="Edit expenses" size="lg" className="ex-modal">
        {editing.isError ? <p className="field-error">Could not load this entry.</p> : <Skeleton height={240} />}
      </Modal>
    )
  }
  return <ExpenseForm open={open} onClose={onClose} customer={editing.data?.customer ?? customer ?? null} entry={editing.data ?? null} />
}

function ExpenseForm({ open, onClose, customer, entry }: { open: boolean; onClose: () => void; customer: ClientRef | null; entry: ExpenseEntryDetailDto | null }) {
  const refresh = useRefreshExpenses()
  const categories = useExpenseCategories()
  const form = useZodForm(expenseEntrySchema, {
    defaultValues: entry
      ? {
          customerId: entry.customer.id,
          eventId: entry.event?.id ?? '',
          date: entry.date,
          paymentMode: entry.paymentMode,
          status: entry.status,
          items: entry.items.map((i) => ({ categoryId: i.category.id, amount: (i.amountPaise / 100) as number, note: i.note ?? '' })),
        }
      : { customerId: customer?.id ?? '', eventId: '', date: todayIST(), paymentMode: 'UPI', status: 'PAID', items: [emptyRow()] },
  })
  const rows = useFieldArray({ control: form.control, name: 'items' })
  const [customerId, items, eventId] = useWatch({ control: form.control, name: ['customerId', 'items', 'eventId'] }) as [string, { amount: unknown }[], string | null]
  const events = useCustomerEvents(customerId || null)
  const [addingFor, setAddingFor] = useState<number | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [removed, setRemoved] = useState<string[]>([])
  const kept: ExpenseAttachmentDto[] = (entry?.attachments ?? []).filter((a) => !removed.includes(a.id))

  // Another customer: the event list changes, so the event goes back to General.
  const lastCustomer = useRef(customerId)
  useEffect(() => {
    if (customerId !== lastCustomer.current) {
      lastCustomer.current = customerId
      form.setValue('eventId', '')
    }
  }, [customerId, form])

  const totalPaise = useMemo(() => (items ?? []).reduce((s, i) => s + (Number(i.amount) > 0 ? toPaise(Number(i.amount)) : 0), 0), [items])
  const n = rows.fields.length

  const save = useMutation({
    mutationFn: async (body: object) => {
      const saved = entry ? await api.put<ExpenseEntryDetailDto>(`/expenses/entries/${entry.id}`, body) : await api.post<ExpenseEntryDetailDto>('/expenses/entries', body)
      // Bills after the entry: one upload each. A failed one doesn't undo the saved expense.
      const failed: string[] = []
      for (const f of files) {
        const fd = new FormData()
        fd.append('file', f)
        await api.post(`/expenses/entries/${saved.id}/attachments`, fd).catch(() => failed.push(f.name))
      }
      for (const id of removed) await api.delete(`/expenses/entries/${saved.id}/attachments/${id}`).catch(() => undefined)
      return { saved, failed }
    },
    onSuccess: async ({ saved, failed }) => {
      await refresh()
      const what = saved.itemCount === 1 ? 'Expense' : `${saved.itemCount} expenses`
      toast.success(`${what} saved · ${formatMoney(saved.totalPaise)}`)
      if (failed.length) toast.warning(`Couldn’t upload ${failed.join(', ')}`, { description: 'Open the entry and add the bill again.' })
      onClose()
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty || files.length > 0 || removed.length > 0, onClose)

  const pickFiles = (list: FileList | null) => {
    setFileError(null)
    const ok: File[] = []
    for (const f of Array.from(list ?? [])) {
      if (!/^image\//.test(f.type) && f.type !== 'application/pdf') setFileError(`${f.name} isn’t an image or PDF`)
      else if (f.size > EXPENSE_ATTACHMENT_MAX_MB * MB) setFileError(`${f.name} is larger than ${EXPENSE_ATTACHMENT_MAX_MB} MB`)
      else ok.push(f)
    }
    setFiles((cur) => [...cur, ...ok])
  }

  const errors = form.formState.errors
  return (
    <Modal
      open={open}
      onClose={close}
      title={entry ? 'Edit expenses' : 'Add expenses'}
      subtitle={entry ? `${entry.customer.name} · ${formatDate(entry.date)}` : 'Add one or more costs for a customer’s event'}
      icon="wallet2"
      size="lg"
      className="ex-modal ex-form-modal"
      busy={save.isPending}
      footer={
        <>
          <button className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="ex-form" icon="check2">
            {n > 1 ? `Save ${n} expenses` : 'Save expense'}
          </SubmitButton>
        </>
      }
    >
      <form id="ex-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="expense-form">
        <div className="form-grid">
          <ClientSelectField form={form} name="customerId" label="Customer" initial={customer} full hint="Search by name or phone" />
          <FieldShell label="Event" htmlFor="ex-event" error={errors.eventId?.message}>
            {/* Controlled: the events load after the form opens, and the saved event must still show. */}
            <select
              id="ex-event"
              value={eventId ?? ''}
              onChange={(e) => form.setValue('eventId', e.target.value, { shouldDirty: true })}
              disabled={!customerId}
            >
              <option value="">General (no event)</option>
              {(events.data ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title} · {formatDate(e.date)}
                </option>
              ))}
            </select>
          </FieldShell>
          <TextField form={form} name="date" label="Date" type="date" required />
        </div>

        <fieldset className="ex-rows">
          <legend>Expenses</legend>
          {rows.fields.map((row, i) => {
            const reg = form.register(`items.${i}.categoryId`)
            const err = errors.items?.[i]
            return (
              <div className="ex-row" key={row.id} data-testid="expense-row">
                <span className="ex-row-no" aria-hidden="true">
                  {i + 1}
                </span>
                <FieldShell label="Category" htmlFor={`ex-cat-${i}`} required error={err?.categoryId?.message}>
                  <select
                    id={`ex-cat-${i}`}
                    {...reg}
                    onChange={(e) => {
                      if (e.target.value === NEW) {
                        form.setValue(`items.${i}.categoryId`, '')
                        setAddingFor(i)
                        return
                      }
                      void reg.onChange(e)
                    }}
                  >
                    <option value="">Choose…</option>
                    {(categories.data ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value={NEW}>+ Add new category…</option>
                  </select>
                </FieldShell>
                <FieldShell label="Amount (₹)" htmlFor={`ex-amt-${i}`} required error={err?.amount?.message}>
                  <input
                    id={`ex-amt-${i}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    {...form.register(`items.${i}.amount`)}
                    onInput={(e) => {
                      const t = e.currentTarget
                      const clean = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')
                      if (clean !== t.value) t.value = clean
                    }}
                  />
                </FieldShell>
                <FieldShell label="Note" htmlFor={`ex-note-${i}`} error={err?.note?.message}>
                  <input id={`ex-note-${i}`} maxLength={EXPENSE_NOTE_MAX} placeholder="Optional" {...form.register(`items.${i}.note`)} />
                </FieldShell>
                {n > 1 && (
                  <button type="button" className="link ex-row-remove" onClick={() => rows.remove(i)} aria-label={`Remove expense ${i + 1}`}>
                    Remove
                  </button>
                )}
                {addingFor === i && (
                  <InlineCategory
                    onCancel={() => setAddingFor(null)}
                    onDone={(id) => {
                      setAddingFor(null)
                      form.setValue(`items.${i}.categoryId`, id, { shouldValidate: true, shouldDirty: true })
                    }}
                  />
                )}
              </div>
            )
          })}
          {errors.items?.message && <p className="field-error">{errors.items.message}</p>}
          <div className="ex-rows-foot">
            <button type="button" className="btn btn-ghost" onClick={() => rows.append(emptyRow())} disabled={n >= EXPENSE_ITEMS_MAX}>
              <i className="bi bi-plus-lg" /> Add another expense
            </button>
            <p className="ex-live-total" aria-live="polite">
              Total <strong data-testid="form-total">{formatMoney(totalPaise)}</strong>
            </p>
          </div>
        </fieldset>

        <div className="form-grid">
          <FieldShell label="Payment mode" htmlFor="ex-mode-UPI" required error={errors.paymentMode?.message}>
            <div className="ex-choice" role="radiogroup" aria-label="Payment mode">
              {EXPENSE_PAYMENT_MODES.map((m) => (
                <label key={m} className="ex-choice-opt">
                  <input type="radio" id={`ex-mode-${m}`} value={m} {...form.register('paymentMode')} />
                  <span>{EXPENSE_PAYMENT_MODE_LABELS[m]}</span>
                </label>
              ))}
            </div>
          </FieldShell>
          <FieldShell label="Status" htmlFor="ex-status-PAID" required error={errors.status?.message}>
            <div className="ex-choice" role="radiogroup" aria-label="Status">
              {EXPENSE_STATUSES.map((s) => (
                <label key={s} className={`ex-choice-opt ${s === 'PAID' ? 'paid' : 'pending'}`}>
                  <input type="radio" id={`ex-status-${s}`} value={s} {...form.register('status')} />
                  <span>{EXPENSE_STATUS_LABELS[s]}</span>
                </label>
              ))}
            </div>
          </FieldShell>
          <FieldShell label="Bills / receipts" htmlFor="ex-files" full error={fileError ?? undefined} hint={`Images or PDFs, up to ${EXPENSE_ATTACHMENT_MAX_MB} MB each`}>
            <input id="ex-files" type="file" multiple accept="image/*,application/pdf" onChange={(e) => (pickFiles(e.target.files), (e.target.value = ''))} />
            {(kept.length > 0 || files.length > 0) && (
              <ul className="ex-file-list">
                {kept.map((a) => (
                  <li key={a.id}>
                    <a href={fileUrl(a.fileUrl)} target="_blank" rel="noreferrer" className="link">
                      {a.fileName}
                    </a>
                    <button type="button" className="icon-btn" aria-label={`Remove ${a.fileName}`} onClick={() => setRemoved((r) => [...r, a.id])}>
                      <i className="bi bi-x-lg" />
                    </button>
                  </li>
                ))}
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    <span>{f.name}</span>
                    <button type="button" className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                      <i className="bi bi-x-lg" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </FieldShell>
        </div>
      </form>
    </Modal>
  )
}
