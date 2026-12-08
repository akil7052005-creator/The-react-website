import {
  CQ_DESCRIPTIONS_MAX,
  CQ_ICON_LABELS,
  CQ_ICON_SVG,
  CQ_ICONS,
  CQ_ITEMS_MAX,
  cqIconFor,
  cqOfferLines,
  cqStoredDiscount,
  customerQuotationSchema,
  formatINR,
  quotationServices,
  todayIST,
  type CqDefaultsDto,
  type CqIcon,
  type CustomerQuotationDetailDto,
  type CustomerQuotationInput,
} from '@weddyzone/shared'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState, type DragEvent } from 'react'
import { useFieldArray, useWatch, type FieldErrors } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { formatDate } from '../../utils/format'
import { applyApiErrors, FieldShell, TextField, useGuardedClose, useZodForm } from '../form/form'
import { SuggestField } from '../form/SuggestField'
import { Modal } from '../Modal'
import { categoryKeys, useStudioCategories } from '../categories/categoriesApi'
import { CategoryManager, NewServiceForm } from '../categories/ServiceCategories'
import { CardSkeleton, ErrorState, Spinner } from '../ui'
import { fetchPreview, generateCq, useCqDefaults, useCustomerSuggestions, useRefreshCq, type CustomerSuggestion } from './cqApi'

type Form = ReturnType<typeof useZodForm<typeof customerQuotationSchema>>

export function CqIconGlyph({ icon, size = 20 }: { icon: CqIcon; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CQ_ICON_SVG[icon] }} />
  )
}

const rupees = (p: number) => String(p / 100)

function initialValues(q: CustomerQuotationDetailDto | null, d: CqDefaultsDto): CustomerQuotationInput {
  if (q)
    return {
      customerName: q.customerName,
      phone: q.phone.replace(/^\+91/, ''),
      event: q.event,
      eventDate: q.eventDate,
      endDate: q.endDate ?? '',
      location: q.location,
      title: q.title,
      descriptions: q.descriptions.map((r) => ({ id: r.id, label: r.label, quantity: r.quantity, icon: r.icon })),
      items: q.items.map((i) => ({ id: i.id, label: i.label })),
      price: rupees(q.pricePaise) as unknown as number,
      offerText: q.offerText ?? '',
      discountType: q.discountType,
      discountValue: (q.discountType === 'NONE' ? '' : q.discountType === 'AMOUNT' ? rupees(q.discountValue) : String(q.discountValue)) as unknown as number,
      offerValidTill: q.offerValidTill ?? '',
      contactName: q.contact.name ?? '',
      contactRole: q.contact.role ?? '',
      contactPhone: (q.contact.phone ?? '').replace(/^\+91/, ''),
      contactEmail: q.contact.email ?? '',
      contactWebsite: q.contact.website ?? '',
    }
  return {
    customerName: '',
    phone: '',
    event: '',
    eventDate: '',
    endDate: '',
    location: '',
    title: 'Photography and videography',
    descriptions: ['Traditional photography', 'Traditional videography', 'Candid photography', 'Drone'].map((label) => ({ id: '', label, quantity: 1, icon: '' as unknown as CqIcon })),
    items: [],
    price: '' as unknown as number,
    offerText: '',
    discountType: 'NONE',
    discountValue: '' as unknown as number,
    offerValidTill: '',
    contactName: d.contact.name ?? '',
    contactRole: d.contact.role ?? '',
    contactPhone: (d.contact.phone ?? '').replace(/^\+91/, ''),
    contactEmail: d.contact.email ?? '',
    contactWebsite: d.contact.website ?? '',
  }
}

/**
 * Customer name / Phone: suggests this studio's customers from its bookings and earlier customer quotations
 * (2+ letters of a name, or 4+ digits of a phone). Picking one fills the customer's details; with no match
 * the field is a plain text field.
 */
function CustomerField({ form, name, onPick }: { form: Form; name: 'customerName' | 'phone'; onPick: (s: CustomerSuggestion) => void }) {
  const [q, setQ] = useState('')
  const onQuery = useCallback(
    (t: string) => {
      if (name === 'phone') {
        const d = t.replace(/\D/g, '')
        setQ(d.length >= 4 ? d : '')
      } else {
        const v = t.trim()
        setQ(v.replace(/[^\p{L}]/gu, '').length >= 2 ? v : '')
      }
    },
    [name],
  )
  const items = useCustomerSuggestions(q)
  const error = form.formState.errors[name]?.message as string | undefined
  return (
    <SuggestField<CustomerSuggestion>
      id={`cq-${name}`}
      label={name === 'phone' ? 'Phone' : 'Customer name'}
      required
      error={error}
      hint={name === 'phone' ? '10-digit mobile number' : undefined}
      reg={form.register(name)}
      inputProps={name === 'phone' ? { type: 'tel', inputMode: 'tel', placeholder: '98765 43210' } : { maxLength: 80 }}
      onQuery={onQuery}
      items={items}
      listLabel="Customers found"
      itemKey={(x) => x.key}
      onPick={onPick}
      renderItem={(x) => (
        <>
          <strong>
            {x.name} · {x.phone.replace(/^\+91/, '')} <em className="cq-tag">{x.tag}</em>
          </strong>
          <span>{[x.event, formatDate(x.eventDate), x.location].filter(Boolean).join(' · ')}</span>
        </>
      )}
    />
  )
}

function Descriptions({ form }: { form: Form }) {
  const { fields, append, remove, move } = useFieldArray({ control: form.control, name: 'descriptions', keyName: 'key' })
  const values = useWatch({ control: form.control, name: 'descriptions' })
  const [dragging, setDragging] = useState<number | null>(null)
  const errors = form.formState.errors.descriptions as (FieldErrors & { message?: string; root?: { message?: string } }) | undefined
  const listError = errors?.message ?? errors?.root?.message
  // SHARED_CATEGORIES_ENABLED: each row picks a service from the studio's shared list (also used by Assign
  // team). Nothing while it is off.
  const categories = useStudioCategories().data
  const services = categories ? quotationServices(categories) : []
  /** The row whose dropdown opened "add" or "edit or delete", shown under it. */
  const [panel, setPanel] = useState<{ row: string; mode: 'add' | 'manage' } | null>(null)
  const pickService = (i: number, name: string) => form.setValue(`descriptions.${i}.label` as const, name, { shouldDirty: true, shouldValidate: true })
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault()
    if (dragging !== null && dragging !== to) move(dragging, to)
    setDragging(null)
  }
  return (
    <fieldset className="qt-rows field full">
      <legend>
        Descriptions{' '}
        <span className="req" aria-hidden="true">
          *
        </span>
      </legend>
      <ol className="qt-row-list">
        {fields.map((f, i) => {
          const rowErr = (errors as Record<number, { label?: { message?: string }; quantity?: { message?: string } }> | undefined)?.[i]
          const v = values?.[i]
          const icon = (v?.icon as CqIcon) || cqIconFor(String(v?.label ?? ''))
          return (
            <li
              key={f.key}
              className={`qt-row cq-row${dragging === i ? ' dragging' : ''}${rowErr ? ' has-error' : ''}`}
              draggable
              onDragStart={() => setDragging(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => onDrop(e, i)}
              onDragEnd={() => setDragging(null)}
            >
              <div className={`qt-row-main${categories ? ' cq-cats' : ''}`}>
                <span className="cq-handle" aria-hidden="true" title="Drag to reorder">
                  <i className="bi bi-grip-vertical" />
                </span>
                <span className="cq-tile" aria-hidden="true">
                  <CqIconGlyph icon={icon} />
                </span>
                <label htmlFor={`cq-d-${i}`} className="sr-only">
                  Description {i + 1}
                </label>
                <input id={`cq-d-${i}`} className="cq-desc" maxLength={120} placeholder="Description" aria-invalid={Boolean(rowErr?.label) || undefined} {...form.register(`descriptions.${i}.label` as const)} />
                {categories && (
                  <select
                    className="cq-service"
                    aria-label={`Category ${i + 1}`}
                    // Always shows "Category": picking one writes its name into the box beside it.
                    value=""
                    onChange={(e) => {
                      if (e.target.value === '__new') setPanel({ row: f.key, mode: 'add' })
                      else if (e.target.value === '__manage') setPanel({ row: f.key, mode: 'manage' })
                      else if (e.target.value) pickService(i, e.target.value)
                    }}
                  >
                    <option value="" disabled hidden>
                      Category
                    </option>
                    {services.map((s) => (
                      <option key={s.id} value={s.serviceName}>
                        {s.serviceName}
                      </option>
                    ))}
                    <option value="__new">+ Add new category</option>
                    <option value="__manage">Edit or delete categories…</option>
                  </select>
                )}
                <label htmlFor={`cq-q-${i}`} className="sr-only">
                  Quantity {i + 1}
                </label>
                <input id={`cq-q-${i}`} className="cq-qty" type="number" inputMode="numeric" min={1} max={99} aria-invalid={Boolean(rowErr?.quantity) || undefined} {...form.register(`descriptions.${i}.quantity` as const)} />
                <label htmlFor={`cq-i-${i}`} className="sr-only">
                  Icon {i + 1}
                </label>
                <select id={`cq-i-${i}`} className="cq-icon" {...form.register(`descriptions.${i}.icon` as const)}>
                  <option value="">Auto ({CQ_ICON_LABELS[cqIconFor(String(v?.label ?? ''))]})</option>
                  {CQ_ICONS.map((k) => (
                    <option key={k} value={k}>
                      {CQ_ICON_LABELS[k]}
                    </option>
                  ))}
                </select>
                <input type="hidden" {...form.register(`descriptions.${i}.id` as const)} />
                <div className="qt-row-btns">
                  <button type="button" className="icon-btn" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move description ${i + 1} up`}>
                    <i className="bi bi-arrow-up" />
                  </button>
                  <button type="button" className="icon-btn" onClick={() => move(i, i + 1)} disabled={i === fields.length - 1} aria-label={`Move description ${i + 1} down`}>
                    <i className="bi bi-arrow-down" />
                  </button>
                  <button type="button" className="icon-btn rm-danger" onClick={() => remove(i)} aria-label={`Remove description ${i + 1}`}>
                    <i className="bi bi-x-lg" />
                  </button>
                </div>
              </div>
              {(rowErr?.label || rowErr?.quantity) && (
                <p className="field-error" role="alert">
                  <i className="bi bi-exclamation-circle" /> {rowErr.label?.message ?? `Quantity: ${rowErr.quantity?.message}`}
                </p>
              )}
              {categories && panel?.row === f.key && panel.mode === 'add' && (
                <NewServiceForm
                  idPrefix={`cq-new-${i}`}
                  onCancel={() => setPanel(null)}
                  onSaved={(c) => {
                    if (c.serviceName) pickService(i, c.serviceName)
                    setPanel(null)
                  }}
                />
              )}
              {categories && panel?.row === f.key && panel.mode === 'manage' && <CategoryManager categories={categories} idPrefix="cq-cat" onClose={() => setPanel(null)} />}
            </li>
          )
        })}
      </ol>
      {listError && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {listError}
        </p>
      )}
      {fields.length < CQ_DESCRIPTIONS_MAX && (
        <button type="button" className="btn btn-ghost btn-sm qt-add" onClick={() => append({ id: '', label: '', quantity: 1, icon: '' as unknown as CqIcon })}>
          <i className="bi bi-plus-lg" /> Add description
        </button>
      )}
    </fieldset>
  )
}

function Items({ form }: { form: Form }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'items', keyName: 'key' })
  const errors = form.formState.errors.items as Record<number, { label?: { message?: string } }> | undefined
  return (
    <fieldset className="qt-rows field full">
      <legend>Items to be delivered</legend>
      {fields.length === 0 && <p className="field-hint">Optional. Leave empty to hide this part of the image (the Total then fills the width).</p>}
      <ol className="qt-row-list">
        {fields.map((f, i) => (
          <li key={f.key} className={`qt-row${errors?.[i] ? ' has-error' : ''}`}>
            <div className="qt-row-main">
              <label htmlFor={`cq-item-${i}`} className="sr-only">
                Item {i + 1}
              </label>
              <input id={`cq-item-${i}`} maxLength={120} placeholder="e.g. 1 album (40 sheets)" {...form.register(`items.${i}.label` as const)} />
              <input type="hidden" {...form.register(`items.${i}.id` as const)} />
              <button type="button" className="icon-btn rm-danger" onClick={() => remove(i)} aria-label={`Remove item ${i + 1}`}>
                <i className="bi bi-x-lg" />
              </button>
            </div>
            {errors?.[i]?.label && (
              <p className="field-error" role="alert">
                <i className="bi bi-exclamation-circle" /> {errors[i].label!.message}
              </p>
            )}
          </li>
        ))}
      </ol>
      {fields.length < CQ_ITEMS_MAX && (
        <button type="button" className="btn btn-ghost btn-sm qt-add" onClick={() => append({ id: '', label: '' })}>
          <i className="bi bi-plus-lg" /> Add item
        </button>
      )}
    </fieldset>
  )
}

function CqFormBody({ quotation, defaults, onClose, onGenerated }: { quotation: CustomerQuotationDetailDto | null; defaults: CqDefaultsDto; onClose: () => void; onGenerated: (q: CustomerQuotationDetailDto) => void }) {
  const refresh = useRefreshCq()
  const qc = useQueryClient()
  const [saved, setSaved] = useState(quotation)
  const form = useZodForm(customerQuotationSchema, { defaultValues: initialValues(quotation, defaults) })
  const [price, discountType, discountValue, offerText, offerValidTill, eventDate] = useWatch({ control: form.control, name: ['price', 'discountType', 'discountValue', 'offerText', 'offerValidTill', 'eventDate'] })
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'preview' | 'generate' | null>(null)
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  const pricePaise = Math.round(Number(price) * 100) || 0
  const dv = Number(discountValue) || 0
  const offer = pricePaise
    ? cqOfferLines(pricePaise, { offerText: String(offerText ?? '').trim() || null, discountType: discountType ?? 'NONE', discountValue: cqStoredDiscount({ discountType: discountType ?? 'NONE', discountValue: dv }), offerValidTill: String(offerValidTill ?? '') || null }, todayIST())
    : null
  const validTill = String(offerValidTill ?? '')
  const expired = Boolean(validTill && validTill < todayIST() && (dv > 0 || String(offerText ?? '').trim()))
  // A warning only (saving still works): an offer valid after the event is usually a typo.
  const lateOffer = Boolean(validTill && eventDate && validTill > String(eventDate))
  const warnLate = () => {
    if (lateOffer) toast.warning('“Offer valid till” is after the event date. Saved anyway; check the dates.')
  }

  const save = async (v: unknown) => {
    const q = saved ? await api.put<CustomerQuotationDetailDto>(`/customer-quotations/${saved.id}`, v) : await api.post<CustomerQuotationDetailDto>('/customer-quotations', v)
    setSaved(q)
    form.reset(form.getValues())
    await refresh()
    // A service typed into a description may now be a category of its own ("TV" → "TV operator").
    await qc.invalidateQueries({ queryKey: categoryKeys.all })
    return q
  }

  const run = (what: 'save' | 'preview' | 'generate') =>
    form.handleSubmit(async (v) => {
      setBusy(what)
      try {
        if (what === 'preview') {
          const blob = await fetchPreview(v)
          setPreview(URL.createObjectURL(blob))
        } else if (what === 'save') {
          let q = await save(v)
          // A quotation that already has an image: the change becomes its next version.
          if (q.currentVersion > 0 && q.changedSinceVersion) {
            q = await generateCq(q.id)
            setSaved(q)
            await refresh()
          }
          toast.success(q.currentVersion > 0 ? `${q.number} saved (version ${q.currentVersion})` : `${q.number} saved as a draft`)
          warnLate()
        } else {
          const q = await save(v)
          warnLate()
          const g = await generateCq(q.id)
          await refresh()
          onGenerated(g)
        }
      } catch (e) {
        applyApiErrors(form, e)
      } finally {
        setBusy(null)
      }
    })()

  // A known customer picked in Customer name / Phone: their details are filled (whatever exists); all stay editable.
  const pick = (p: CustomerSuggestion) => {
    const o = { shouldDirty: true, shouldValidate: true } as const
    form.setValue('customerName', p.name, o)
    form.setValue('phone', p.phone.replace(/^\+91/, ''), o)
    if (p.event) form.setValue('event', p.event, o)
    if (p.location) form.setValue('location', p.location, o)
    if (p.eventDate) form.setValue('eventDate', p.eventDate, o)
    if (p.endDate) form.setValue('endDate', p.endDate, o)
  }

  const close = useGuardedClose(form.formState.isDirty, onClose)
  const editingSent = Boolean(saved && saved.currentVersion > 0)

  return (
    <Modal
      open
      onClose={close}
      title={saved ? `Edit ${saved.number}` : 'New customer quotation'}
      icon="file-earmark-image"
      size="lg"
      busy={busy !== null}
      className="qt-modal cq-modal"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => void run('save')} disabled={busy !== null}>
            {busy === 'save' ? <Spinner size={14} /> : <i className="bi bi-save" />} Save draft
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void run('preview')} disabled={busy !== null}>
            {busy === 'preview' ? <Spinner size={14} /> : <i className="bi bi-eye" />} Preview
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void run('generate')} disabled={busy !== null}>
            {busy === 'generate' ? <Spinner size={14} /> : <i className="bi bi-send" />} Generate &amp; send
          </button>
        </>
      }
    >
      <form id="cq-form" noValidate onSubmit={(e) => (e.preventDefault(), void run('generate'))} data-testid="cq-form">
        {editingSent && (
          <p className="cq-note" role="status">
            <i className="bi bi-info-circle" /> This quotation has an image (version {saved!.currentVersion}). Saving changes makes version {saved!.currentVersion + 1}; earlier versions stay viewable.
          </p>
        )}
        <fieldset className="qt-group">
          <legend>Customer</legend>
          <div className="form-grid">
            <CustomerField form={form} name="customerName" onPick={pick} />
            <CustomerField form={form} name="phone" onPick={pick} />
            <TextField form={form} name="event" label="Event" required maxLength={80} idPrefix="cq" placeholder="e.g. Wedding" />
            <TextField form={form} name="location" label="Event location" required maxLength={120} idPrefix="cq" />
            <TextField form={form} name="eventDate" label="Event date" required type="date" idPrefix="cq" />
            <TextField form={form} name="endDate" label="End date" type="date" min={eventDate || undefined} idPrefix="cq" hint="Optional" />
          </div>
        </fieldset>

        <fieldset className="qt-group">
          <legend>Quotation</legend>
          <div className="form-grid">
            <TextField form={form} name="title" label="Title (the “Quotation for” line)" required maxLength={120} idPrefix="cq" full />
            <Descriptions form={form} />
            <Items form={form} />
            <TextField form={form} name="price" label="Total price (₹, package price)" required type="number" inputMode="decimal" min={0} step="0.01" idPrefix="cq" />
          </div>
        </fieldset>

        <fieldset className="qt-group">
          <legend>Offer (optional)</legend>
          <div className="form-grid">
            <TextField form={form} name="offerText" label="Offer text" maxLength={200} idPrefix="cq" full placeholder="e.g. Early booking offer" />
            <FieldShell label="Discount" htmlFor="cq-discountType">
              <select id="cq-discountType" {...form.register('discountType')}>
                <option value="NONE">None</option>
                <option value="PERCENT">%</option>
                <option value="AMOUNT">₹</option>
              </select>
            </FieldShell>
            {discountType !== 'NONE' && (
              <TextField form={form} name="discountValue" label={discountType === 'PERCENT' ? 'Discount (%)' : 'Discount (₹)'} required type="number" inputMode="decimal" min={0} step={discountType === 'PERCENT' ? '1' : '0.01'} idPrefix="cq" />
            )}
            <TextField form={form} name="offerValidTill" label="Offer valid till" type="date" idPrefix="cq" hint="Optional. After this date the offer is not shown." />
          </div>
          {offer && (
            <p className="qt-final" aria-live="polite">
              Offer: <strong>{offer.headline}</strong>
              {offer.detail ? ` / ${offer.detail}` : ''}
            </p>
          )}
          {expired && <p className="field-hint">This offer has expired, so it won’t be shown and the full price ({formatINR(pricePaise)}) is used.</p>}
          {lateOffer && !expired && (
            <p className="field-hint cq-warn" role="status" data-testid="cq-late-offer">
              <i className="bi bi-exclamation-triangle" aria-hidden="true" /> “Offer valid till” is after the event date. You can still save.
            </p>
          )}
        </fieldset>

        <fieldset className="qt-group">
          <legend>Contact footer</legend>
          <p className="field-hint">
            From <Link to="/settings/studio">Settings → Studio details</Link>. Change them for this quotation if needed; empty ones are hidden in the image.
          </p>
          <div className="form-grid">
            <TextField form={form} name="contactName" label="Name" maxLength={80} idPrefix="cq" />
            <TextField form={form} name="contactRole" label="Role" maxLength={60} idPrefix="cq" />
            <TextField form={form} name="contactPhone" label="Phone" type="tel" inputMode="tel" idPrefix="cq" />
            <TextField form={form} name="contactEmail" label="Email" type="email" idPrefix="cq" />
            <TextField form={form} name="contactWebsite" label="Website" idPrefix="cq" full />
          </div>
        </fieldset>
      </form>
      {preview && (
        <Modal open onClose={() => setPreview(null)} title="Preview" subtitle="Not saved and not sent" icon="eye" size="lg">
          <img className="cq-preview-img" src={preview} alt="Preview of the quotation image" data-testid="cq-preview" />
        </Modal>
      )}
    </Modal>
  )
}

/** New (quotation null) or Edit. Loads the studio's details from Settings first. */
export function CqFormModal({ quotation, onClose, onGenerated }: { quotation: CustomerQuotationDetailDto | null; onClose: () => void; onGenerated: (q: CustomerQuotationDetailDto) => void }) {
  const d = useCqDefaults()
  if (d.isPending || d.isError)
    return (
      <Modal open onClose={onClose} title={quotation ? `Edit ${quotation.number}` : 'New customer quotation'} icon="file-earmark-image" size="lg">
        {d.isError ? <ErrorState error={d.error} onRetry={() => d.refetch()} /> : <CardSkeleton rows={6} />}
      </Modal>
    )
  return <CqFormBody quotation={quotation} defaults={d.data} onClose={onClose} onGenerated={onGenerated} />
}
