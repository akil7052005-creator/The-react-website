import { useQuery } from '@tanstack/react-query'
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
  todayIST,
  type BookingDto,
  type CqDefaultsDto,
  type CqIcon,
  type CustomerQuotationDetailDto,
  type CustomerQuotationInput,
  type Paginated,
  type QuotationSuggestionDto,
} from '@weddyzone/shared'
import { useEffect, useState, type DragEvent } from 'react'
import { useFieldArray, useWatch, type FieldErrors } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { formatDate } from '../../utils/format'
import { applyApiErrors, FieldShell, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { useQuotationsLive } from '../quotations/quotationsApi'
import { CardSkeleton, ErrorState, Spinner } from '../ui'
import { fetchPreview, generateCq, useCqDefaults, useEnquiryFormsHidden, useRefreshCq } from './cqApi'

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

type Pick = { key: string; name: string; phone: string; event: string; eventDate: string; location?: string; from: 'Response' | 'Booking' }

/**
 * "Pick from Responses / Bookings": fills the customer fields (uses the existing searches, unchanged). With
 * ENQUIRY_FORMS_UI_HIDDEN (Responses hidden too): "Pick from Bookings", bookings only.
 */
function CustomerPicker({ onPick }: { onPick: (p: Pick) => void }) {
  const quotationsLive = useQuotationsLive()
  const formsHidden = useEnquiryFormsHidden()
  const responsesLive = quotationsLive && !formsHidden
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])
  const on = q.length >= 2
  const responses = useQuery({ queryKey: ['cq-pick', 'responses', q], queryFn: () => api.get<QuotationSuggestionDto[]>('/quotation-responses/search', { q }), enabled: on && responsesLive, retry: false })
  const bookings = useQuery({ queryKey: ['cq-pick', 'bookings', q], queryFn: () => api.get<Paginated<BookingDto>>('/bookings', { search: q, limit: 5 }), enabled: on, retry: false })
  const list: Pick[] = on
    ? [
        ...(responsesLive ? (responses.data ?? []) : []).map((r) => ({ key: `r-${r.id}`, name: r.name, phone: r.phone, event: r.event, eventDate: r.eventDate, location: r.location, from: 'Response' as const })),
        ...(bookings.data?.data ?? []).map((b) => ({ key: `b-${b.id}`, name: b.customerName, phone: b.phone, event: b.eventName, eventDate: b.eventDate, from: 'Booking' as const })),
      ]
    : []
  return (
    <div className="cq-pick field full">
      <label htmlFor="cq-pick">{responsesLive ? 'Pick from Responses / Bookings' : 'Pick from Bookings'}</label>
      <input id="cq-pick" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a name or phone" autoComplete="off" />
      {on && (
        <ul className="cq-pick-list" aria-label="Customers found">
          {(responses.isFetching || bookings.isFetching) && list.length === 0 && (
            <li className="muted">
              <Spinner size={14} /> Searching…
            </li>
          )}
          {!responses.isFetching && !bookings.isFetching && list.length === 0 && <li className="muted">No one found</li>}
          {list.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => {
                  onPick(p)
                  setText('')
                }}
              >
                <strong>
                  {p.name} · {p.phone.replace(/^\+91/, '')}
                </strong>
                <span>
                  {p.from} · {p.event} · {formatDate(p.eventDate)}
                  {p.location ? ` · ${p.location}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Descriptions({ form }: { form: Form }) {
  const { fields, append, remove, move } = useFieldArray({ control: form.control, name: 'descriptions', keyName: 'key' })
  const values = useWatch({ control: form.control, name: 'descriptions' })
  const [dragging, setDragging] = useState<number | null>(null)
  const errors = form.formState.errors.descriptions as (FieldErrors & { message?: string; root?: { message?: string } }) | undefined
  const listError = errors?.message ?? errors?.root?.message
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
              <div className="qt-row-main">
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

  const pick = (p: Pick) => {
    const o = { shouldDirty: true, shouldValidate: true } as const
    form.setValue('customerName', p.name, o)
    form.setValue('phone', p.phone.replace(/^\+91/, ''), o)
    form.setValue('event', p.event, o)
    form.setValue('eventDate', p.eventDate, o)
    if (p.location) form.setValue('location', p.location, o)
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
            <CustomerPicker onPick={pick} />
            <TextField form={form} name="customerName" label="Customer name" required maxLength={80} idPrefix="cq" />
            <TextField form={form} name="phone" label="Phone" required type="tel" inputMode="tel" placeholder="98765 43210" idPrefix="cq" hint="10-digit mobile number" />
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
