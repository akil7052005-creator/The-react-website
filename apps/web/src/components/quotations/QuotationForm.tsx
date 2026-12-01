import { useMutation } from '@tanstack/react-query'
import {
  formatINR,
  QUOTATION_DEFAULT_SERVICES,
  QUOTATION_ITEMS_MAX,
  QUOTATION_SERVICES_MAX,
  quotationFinalPaise,
  quotationSchema,
  storedDiscountValue,
  type QuotationDefaultsDto,
  type QuotationDto,
  type QuotationInput,
} from '@weddyzone/shared'
import { useFieldArray, useWatch, type FieldErrors } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { CardSkeleton, ErrorState } from '../ui'
import { useQuotationDefaults, useRefreshQuotations } from './quotationsApi'

const rupees = (paise: number) => String(paise / 100)

function initialValues(q: QuotationDto | null, d: QuotationDefaultsDto): QuotationInput {
  if (q)
    return {
      title: q.title,
      services: q.services.map((s) => ({ id: s.id, label: s.label })),
      items: q.items.map((s) => ({ id: s.id, label: s.label })),
      price: rupees(q.pricePaise) as unknown as number,
      offerText: q.offerText ?? '',
      discountType: q.discountType,
      discountValue: (q.discountType === 'NONE' ? '' : q.discountType === 'AMOUNT' ? rupees(q.discountValue) : String(q.discountValue)) as unknown as number,
      contactName: q.contact.name ?? '',
      contactRole: q.contact.role ?? '',
      contactPhone: (q.contact.phone ?? '').replace(/^\+91/, ''),
      contactEmail: q.contact.email ?? '',
      contactWebsite: q.contact.website ?? '',
      active: q.active,
    }
  return {
    title: '',
    services: QUOTATION_DEFAULT_SERVICES.map((label) => ({ id: '', label })),
    items: [],
    price: '' as unknown as number,
    offerText: '',
    discountType: 'NONE',
    discountValue: '' as unknown as number,
    contactName: d.contact.name ?? '',
    contactRole: d.contact.role ?? '',
    contactPhone: (d.contact.phone ?? '').replace(/^\+91/, ''),
    contactEmail: d.contact.email ?? '',
    contactWebsite: d.contact.website ?? '',
    active: true,
  }
}

type Rows = 'services' | 'items'

/** Descriptions or items: one text box per row, with move up / down and remove. */
function RowList({ form, name, label, addLabel, max, required }: { form: ReturnType<typeof useZodForm<typeof quotationSchema>>; name: Rows; label: string; addLabel: string; max: number; required?: boolean }) {
  const { fields, append, remove, move } = useFieldArray({ control: form.control, name, keyName: 'key' })
  const errors = form.formState.errors[name] as (FieldErrors & { message?: string; root?: { message?: string } }) | undefined
  const listError = errors?.message ?? errors?.root?.message
  const one = name === 'services' ? 'Description' : 'Item'
  return (
    <fieldset className="qt-rows field full" aria-describedby={listError ? `qt-${name}-error` : undefined}>
      <legend>
        {label}
        {required && (
          <span className="req" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </legend>
      {fields.length === 0 && !required && <p className="field-hint">Optional. Leave empty to hide this section on the customer’s form.</p>}
      <ol className="qt-row-list">
        {fields.map((f, i) => {
          const err = (errors as Record<number, { label?: { message?: string } }> | undefined)?.[i]?.label?.message
          const id = `qt-${name}-${i}`
          return (
            <li key={f.key} className={`qt-row${err ? ' has-error' : ''}`}>
              <div className="qt-row-main">
                <label htmlFor={id} className="sr-only">
                  {one} {i + 1}
                </label>
                <input id={id} maxLength={120} aria-invalid={Boolean(err) || undefined} aria-describedby={err ? `${id}-error` : undefined} placeholder={one} {...form.register(`${name}.${i}.label` as const)} />
                <input type="hidden" {...form.register(`${name}.${i}.id` as const)} />
                <div className="qt-row-btns">
                  <button type="button" className="icon-btn" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${one.toLowerCase()} ${i + 1} up`}>
                    <i className="bi bi-arrow-up" />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1} aria-label={`Move ${one.toLowerCase()} ${i + 1} down`}>
                    <i className="bi bi-arrow-down" />
                  </button>
                  <button type="button" className="icon-btn rm-danger" onClick={() => remove(i)} aria-label={`Remove ${one.toLowerCase()} ${i + 1}`}>
                    <i className="bi bi-x-lg" />
                  </button>
                </div>
              </div>
              {err && (
                <p className="field-error" id={`${id}-error`} role="alert">
                  <i className="bi bi-exclamation-circle" /> {err}
                </p>
              )}
            </li>
          )
        })}
      </ol>
      {listError && (
        <p className="field-error" id={`qt-${name}-error`} role="alert">
          <i className="bi bi-exclamation-circle" /> {listError}
        </p>
      )}
      {fields.length < max && (
        <button type="button" className="btn btn-ghost btn-sm qt-add" onClick={() => append({ id: '', label: '' })}>
          <i className="bi bi-plus-lg" /> {addLabel}
        </button>
      )}
    </fieldset>
  )
}

function Form({ quotation, defaults, onClose }: { quotation: QuotationDto | null; defaults: QuotationDefaultsDto; onClose: () => void }) {
  const refresh = useRefreshQuotations()
  const form = useZodForm(quotationSchema, { defaultValues: initialValues(quotation, defaults) })
  const [price, discountType, discountValue] = useWatch({ control: form.control, name: ['price', 'discountType', 'discountValue'] })
  const pricePaise = Math.round(Number(price) * 100) || 0
  const dv = Number(discountValue)
  const finalPaise = discountType !== 'NONE' && dv > 0 && pricePaise > 0 ? quotationFinalPaise(pricePaise, discountType ?? 'NONE', storedDiscountValue({ discountType: discountType ?? 'NONE', discountValue: dv })) : null

  const save = useMutation({
    mutationFn: (v: unknown) => (quotation ? api.put<QuotationDto>(`/quotations/${quotation.id}`, v) : api.post<QuotationDto>('/quotations', v)),
    onSuccess: async (q) => {
      await refresh()
      toast.success(quotation ? 'Quotation saved' : `Quotation “${q.title}” created`)
      onClose()
    },
    onError: (e) => applyApiErrors(form, e),
  })
  const close = useGuardedClose(form.formState.isDirty, onClose)

  return (
    <Modal
      open
      onClose={close}
      title={quotation ? 'Edit quotation' : 'Create quotation'}
      icon="file-earmark-text"
      size="lg"
      busy={save.isPending}
      className="qt-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="qt-form" icon="check2">
            {quotation ? 'Save quotation' : 'Create quotation'}
          </SubmitButton>
        </>
      }
    >
      <form id="qt-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="quotation-form">
        <div className="form-grid">
          <div className="field full qt-studio">
            <span className="qt-studio-label">Studio name</span>
            <strong data-testid="qt-studio-name">{defaults.studioName}</strong>
            <Link to="/settings/studio" className="qt-studio-link">
              Change in Settings
            </Link>
          </div>
          <TextField form={form} name="title" label="Quotation title" required maxLength={120} idPrefix="qt" full placeholder="e.g. Photography and videography" />
          <RowList form={form} name="services" label="Descriptions (services)" addLabel="Add description" max={QUOTATION_SERVICES_MAX} required />
          <RowList form={form} name="items" label="Items to be delivered" addLabel="Add item" max={QUOTATION_ITEMS_MAX} />
          <TextField form={form} name="price" label="Price (₹, package total)" required type="number" inputMode="decimal" min={0} step="0.01" idPrefix="qt" />
        </div>

        <fieldset className="qt-group">
          <legend>Offer (optional)</legend>
          <div className="form-grid">
            <TextField form={form} name="offerText" label="Offer text" maxLength={200} idPrefix="qt" full placeholder="e.g. Book before 31 December and save" />
            <FieldShell label="Discount" htmlFor="qt-discountType">
              <select id="qt-discountType" {...form.register('discountType')}>
                <option value="NONE">None</option>
                <option value="PERCENT">%</option>
                <option value="AMOUNT">₹</option>
              </select>
            </FieldShell>
            {discountType !== 'NONE' && (
              <TextField form={form} name="discountValue" label={discountType === 'PERCENT' ? 'Discount (%)' : 'Discount (₹)'} required type="number" inputMode="decimal" min={0} step={discountType === 'PERCENT' ? '1' : '0.01'} idPrefix="qt" />
            )}
          </div>
          {finalPaise !== null && (
            <p className="qt-final" aria-live="polite">
              Final price: <s>{formatINR(pricePaise)}</s> <strong>{formatINR(finalPaise)}</strong>
            </p>
          )}
        </fieldset>

        <fieldset className="qt-group">
          <legend>Contact details</legend>
          <p className="field-hint">From Settings → Studio details. You can change them for this quotation.</p>
          <div className="form-grid">
            <TextField form={form} name="contactName" label="Contact person" maxLength={80} idPrefix="qt" />
            <TextField form={form} name="contactRole" label="Role" maxLength={60} idPrefix="qt" placeholder="e.g. Owner" />
            <TextField form={form} name="contactPhone" label="Phone" type="tel" inputMode="tel" idPrefix="qt" placeholder="98765 43210" />
            <TextField form={form} name="contactEmail" label="Email" type="email" idPrefix="qt" />
            <TextField form={form} name="contactWebsite" label="Website" idPrefix="qt" full placeholder="www.yourstudio.in" />
          </div>
        </fieldset>

        <label className="qt-active">
          <input type="checkbox" {...form.register('active')} /> Active (customers can open the link)
        </label>
      </form>
    </Modal>
  )
}

/** Create (quotation null) or Edit. Loads the studio's details from Settings first. */
export function QuotationFormModal({ quotation, onClose }: { quotation: QuotationDto | null; onClose: () => void }) {
  const d = useQuotationDefaults()
  if (d.isPending || d.isError)
    return (
      <Modal open onClose={onClose} title={quotation ? 'Edit quotation' : 'Create quotation'} icon="file-earmark-text" size="lg">
        {d.isError ? <ErrorState error={d.error} onRetry={() => d.refetch()} /> : <CardSkeleton rows={6} />}
      </Modal>
    )
  return <Form quotation={quotation} defaults={d.data} onClose={onClose} />
}
