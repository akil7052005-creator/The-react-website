import {
  CQ_DESCRIPTIONS_MAX,
  CQ_EVENTS_MAX,
  CQ_FORMATS_MAX,
  CQ_ICON_SVG,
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
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { get, useFieldArray, useFormState, useWatch, type FieldValues, type UseFormReturn } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { formatDate } from '../../utils/format'
import { applyApiErrors, FieldShell, TextField, useGuardedClose, useZodForm } from '../form/form'
import { SuggestField } from '../form/SuggestField'
import { Modal, useConfirm } from '../Modal'
import { categoryKeys, useStudioCategories } from '../categories/categoriesApi'
import { CategoryManager, NewServiceForm } from '../categories/ServiceCategories'
import { CardSkeleton, ErrorState, Spinner } from '../ui'
import { CqFormatDesigner } from './CqFormatDesigner'
import { CQ_LIMIT_MESSAGE, fetchPreview, generateCq, useCqDefaults, useCustomerSuggestions, useRefreshCq, type CustomerSuggestion } from './cqApi'

type Form = ReturnType<typeof useZodForm<typeof customerQuotationSchema>>

export function CqIconGlyph({ icon, size = 20 }: { icon: CqIcon; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: CQ_ICON_SVG[icon] }} />
  )
}

const rupees = (p: number) => String(p / 100)

/** An icon the studio chose itself; one that is just what the words give anyway stays automatic, so it follows the words when they change. */
const ownIcon = (r: { label: string; icon: CqIcon }) => (r.icon === cqIconFor(r.label) ? '' : r.icon) as CqIcon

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
      descriptions: q.descriptions.map((r) => ({ id: r.id, label: r.label, quantity: r.quantity, icon: ownIcon(r), notes: r.notes.join('\n') })),
      extraEvents: q.extraEvents.map((e) => ({
        id: e.id,
        event: e.event,
        eventDate: e.eventDate,
        endDate: e.endDate ?? '',
        location: e.location,
        descriptions: e.descriptions.map((r) => ({ id: r.id, label: r.label, quantity: r.quantity, icon: ownIcon(r), notes: r.notes.join('\n') })),
      })),
      // A template that was deleted since is simply Classic again.
      formatId: (d.formats.some((f) => f.id === q.formatId) ? q.formatId : '') as string,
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
    descriptions: ['Traditional photography', 'Traditional videography', 'Candid photography', 'Drone'].map((label) => ({ id: '', label, quantity: 1, icon: '' as unknown as CqIcon, notes: '' })),
    extraEvents: [],
    // The studio's default template (Customize format), or Classic.
    formatId: d.formats.find((f) => f.isDefault)?.id ?? '',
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

type RowError = { label?: { message?: string }; quantity?: { message?: string }; notes?: { message?: string } }
type ListError = { message?: string; root?: { message?: string } }
type Loose = UseFormReturn<FieldValues>

/** The legend of the first event's descriptions: names the event once there is more than one. Watches on its own, so typing does not redraw the form. */
function FirstLegend({ form }: { form: Form }) {
  const [extra, event] = useWatch({ control: (form as unknown as Loose).control, name: ['extraEvents', 'event'] }) as [unknown[] | undefined, string | undefined]
  return <>{(extra?.length ?? 0) > 0 ? `Descriptions for ${String(event ?? '').trim() || 'Event 1'}` : 'Descriptions'}</>
}

interface RowProps {
  form: Loose
  path: string
  i: number
  count: number
  rowKey: string
  who: string
  w: string
  idBase: string
  rowErr: RowError | undefined
  hasCategories: boolean
  services: { id: string; serviceName: string }[]
  dragging: boolean
  panel: 'add' | 'manage' | null
  onMove: (from: number, to: number) => void
  onRemove: (i: number) => void
  onDragStart: (i: number) => void
  onDrop: (e: DragEvent, to: number) => void
  onDragEnd: () => void
  onPanel: (mode: 'add' | 'manage' | null) => void
  onPick: (i: number, name: string) => void
  categories: ReturnType<typeof useStudioCategories>['data']
}

/** One description: the name, its category, the quantity, and short points (notes) shown under it in the image. */
function DescriptionRow(p: RowProps) {
  const { form: f, path, i, who, w, idBase, rowErr } = p
  // Only this row redraws while its own words are typed.
  const label = useWatch({ control: f.control, name: `${path}.${i}.label` }) as string | undefined
  const icon = useWatch({ control: f.control, name: `${path}.${i}.icon` }) as string | undefined
  const [notesOpen, setNotesOpen] = useState(() => String(f.getValues(`${path}.${i}.notes`) ?? '').trim() !== '')
  const glyph = (icon as CqIcon) || cqIconFor(String(label ?? ''))
  return (
    <li
      className={`qt-row cq-row${p.dragging ? ' dragging' : ''}${rowErr ? ' has-error' : ''}`}
      draggable
      onDragStart={() => p.onDragStart(i)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => p.onDrop(e, i)}
      onDragEnd={p.onDragEnd}
    >
      <div className={`qt-row-main${p.hasCategories ? ' cq-cats' : ''}`}>
        <span className="cq-handle" aria-hidden="true" title="Drag to reorder">
          <i className="bi bi-grip-vertical" />
        </span>
        <span className="cq-tile" aria-hidden="true">
          <CqIconGlyph icon={glyph} />
        </span>
        <label htmlFor={`${idBase}-d-${i}`} className="sr-only">
          {who}Description {i + 1}
        </label>
        <input id={`${idBase}-d-${i}`} className="cq-desc" maxLength={120} placeholder="Description" aria-invalid={Boolean(rowErr?.label) || undefined} {...f.register(`${path}.${i}.label`)} />
        {p.hasCategories && (
          <select
            className="cq-service"
            aria-label={`${who}Category ${i + 1}`}
            // Always shows "Category": picking one writes its name into the box beside it.
            value=""
            onChange={(e) => {
              if (e.target.value === '__new') p.onPanel('add')
              else if (e.target.value === '__manage') p.onPanel('manage')
              else if (e.target.value) p.onPick(i, e.target.value)
            }}
          >
            <option value="" disabled hidden>
              Category
            </option>
            {p.services.map((x) => (
              <option key={x.id} value={x.serviceName}>
                {x.serviceName}
              </option>
            ))}
            <option value="__new">+ Add new category</option>
            <option value="__manage">Edit or delete categories…</option>
          </select>
        )}
        <label htmlFor={`${idBase}-q-${i}`} className="sr-only">
          {who}Quantity {i + 1}
        </label>
        <input id={`${idBase}-q-${i}`} className="cq-qty" type="number" inputMode="numeric" min={1} max={99} aria-invalid={Boolean(rowErr?.quantity) || undefined} {...f.register(`${path}.${i}.quantity`)} />
        {/* The icon follows the words by itself; a choice made earlier on an older quotation is kept. */}
        <input type="hidden" {...f.register(`${path}.${i}.icon`)} />
        <input type="hidden" {...f.register(`${path}.${i}.id`)} />
        <div className="qt-row-btns">
          <button type="button" className={`icon-btn${notesOpen ? ' on' : ''}`} onClick={() => setNotesOpen((o) => !o)} aria-expanded={notesOpen} aria-label={`${notesOpen ? 'Hide' : 'Add'} ${w}notes for description ${i + 1}`} title="Notes (points under this description)">
            <i className="bi bi-list-ul" />
          </button>
          <button type="button" className="icon-btn" onClick={() => p.onMove(i, i - 1)} disabled={i === 0} aria-label={`Move ${w}description ${i + 1} up`}>
            <i className="bi bi-arrow-up" />
          </button>
          <button type="button" className="icon-btn" onClick={() => p.onMove(i, i + 1)} disabled={i === p.count - 1} aria-label={`Move ${w}description ${i + 1} down`}>
            <i className="bi bi-arrow-down" />
          </button>
          <button type="button" className="icon-btn rm-danger" onClick={() => p.onRemove(i)} aria-label={`Remove ${w}description ${i + 1}`}>
            <i className="bi bi-x-lg" />
          </button>
        </div>
      </div>
      {/* Kept in the form (hidden, not removed) so closing the box never loses the points. */}
      <div className="cq-notes" hidden={!notesOpen}>
        <label htmlFor={`${idBase}-n-${i}`} className="cq-notes-label">
          Notes <small>(one point on each line, shown as points under the description)</small>
        </label>
        <textarea
          id={`${idBase}-n-${i}`}
          rows={3}
          placeholder={'e.g. Both days\n2 photographers'}
          aria-label={`${who}Notes ${i + 1}`}
          aria-invalid={Boolean(rowErr?.notes) || undefined}
          {...f.register(`${path}.${i}.notes`)}
        />
      </div>
      {(rowErr?.label || rowErr?.quantity || rowErr?.notes) && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {rowErr.label?.message ?? (rowErr.quantity ? `Quantity: ${rowErr.quantity.message}` : rowErr.notes?.message)}
        </p>
      )}
      {p.hasCategories && p.panel === 'add' && (
        <NewServiceForm
          idPrefix={`${idBase}-new-${i}`}
          onCancel={() => p.onPanel(null)}
          onSaved={(c) => {
            if (c.serviceName) p.onPick(i, c.serviceName)
            p.onPanel(null)
          }}
        />
      )}
      {p.hasCategories && p.panel === 'manage' && p.categories && <CategoryManager categories={p.categories} idPrefix={`${idBase}-cat`} onClose={() => p.onPanel(null)} />}
    </li>
  )
}

/**
 * The description rows of one event. The first event's list is the form's own "descriptions"; each extra event has
 * its own list at "extraEvents.N.descriptions". `who` makes the ids and screen-reader names unique ("" for the
 * first event, "Event 2 " for the next).
 */
const Descriptions = memo(function Descriptions({ form, path = 'descriptions', who = '', idBase = 'cq', legend }: { form: Form; path?: string; who?: string; idBase?: string; legend?: string }) {
  const f = form as unknown as Loose
  const { fields, append, remove, move } = useFieldArray({ control: f.control, name: path, keyName: 'key' })
  const [dragging, setDragging] = useState<number | null>(null)
  // Its own subscription (not the form's), so the rest of the form can change without redrawing every row.
  const errors = get(useFormState({ control: f.control, name: path }).errors, path) as (Record<number, RowError> & ListError) | undefined
  const listError = errors?.message ?? errors?.root?.message
  const w = who ? who.toLowerCase() : ''
  // SHARED_CATEGORIES_ENABLED: each row picks a service from the studio's shared list (also used by Assign
  // team). Nothing while it is off.
  const categories = useStudioCategories().data
  const services = useMemo(() => (categories ? quotationServices(categories) : []), [categories])
  /** The row whose dropdown opened "add" or "edit or delete", shown under it. */
  const [panel, setPanel] = useState<{ row: string; mode: 'add' | 'manage' } | null>(null)
  const pickService = (i: number, name: string) => f.setValue(`${path}.${i}.label`, name, { shouldDirty: true, shouldValidate: true })
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault()
    if (dragging !== null && dragging !== to) move(dragging, to)
    setDragging(null)
  }
  return (
    <fieldset className="qt-rows field full">
      <legend>
        {legend ?? <FirstLegend form={form} />}{' '}
        {who === '' && (
          <span className="req" aria-hidden="true">
            *
          </span>
        )}
      </legend>
      <ol className="qt-row-list">
        {fields.map((r, i) => (
          <DescriptionRow
            key={r.key}
            form={f}
            path={path}
            i={i}
            count={fields.length}
            rowKey={r.key}
            who={who}
            w={w}
            idBase={idBase}
            rowErr={errors?.[i]}
            hasCategories={Boolean(categories)}
            services={services}
            categories={categories}
            dragging={dragging === i}
            panel={panel?.row === r.key ? panel.mode : null}
            onMove={move}
            onRemove={remove}
            onDragStart={setDragging}
            onDrop={onDrop}
            onDragEnd={() => setDragging(null)}
            onPanel={(mode) => setPanel(mode ? { row: r.key, mode } : null)}
            onPick={pickService}
          />
        ))}
      </ol>
      {listError && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {listError}
        </p>
      )}
      {fields.length < CQ_DESCRIPTIONS_MAX && (
        <button type="button" className="btn btn-ghost btn-sm qt-add" onClick={() => append({ id: '', label: '', quantity: 1, icon: '', notes: '' })}>
          <i className="bi bi-plus-lg" /> Add {w}description
        </button>
      )}
    </fieldset>
  )
})

/** The end date of an extra event: cannot be before its own date. Watches on its own. */
function ExtraEndDate({ form, i }: { form: Form; i: number }) {
  const date = useWatch({ control: (form as unknown as Loose).control, name: `extraEvents.${i}.eventDate` }) as string | undefined
  return <TextField form={form} name={`extraEvents.${i}.endDate` as never} label="End date" type="date" min={date || undefined} idPrefix="cq" hint="Optional" />
}

/** The events after the first: each has its own name, place, dates and descriptions. */
function ExtraEvents({ form }: { form: Form }) {
  const f = form as unknown as Loose
  const { fields, append, remove } = useFieldArray({ control: f.control, name: 'extraEvents', keyName: 'key' })
  const confirm = useConfirm()
  const listError = (get(f.formState.errors, 'extraEvents') as ListError | undefined)?.message
  const ask = async (i: number) => {
    const e = f.getValues(`extraEvents.${i}`) as { event?: string; descriptions?: { label?: string }[] }
    const typed = Boolean(e.event?.trim() || e.descriptions?.some((d) => d.label?.trim()))
    if (typed && !(await confirm({ title: `Remove Event ${i + 2}?`, message: 'Its name, dates and descriptions will be removed from this quotation.', confirmLabel: 'Remove', tone: 'danger', icon: 'trash' }))) return
    remove(i)
  }
  return (
    <>
      {fields.map((r, i) => (
        <fieldset key={r.key} className="qt-group cq-event" data-testid={`cq-event-${i + 2}`}>
          <legend>Event {i + 2}</legend>
          <div className="cq-event-head">
            <button type="button" className="btn btn-ghost btn-sm rm-danger" onClick={() => void ask(i)} aria-label={`Remove event ${i + 2}`}>
              <i className="bi bi-trash" /> Remove event
            </button>
          </div>
          <div className="form-grid">
            <TextField form={form} name={`extraEvents.${i}.event` as never} label="Event" required maxLength={80} idPrefix="cq" placeholder="e.g. Reception" />
            <TextField form={form} name={`extraEvents.${i}.location` as never} label="Event location" required maxLength={120} idPrefix="cq" />
            <TextField form={form} name={`extraEvents.${i}.eventDate` as never} label="Event date" required type="date" idPrefix="cq" />
            <ExtraEndDate form={form} i={i} />
            <Descriptions form={form} path={`extraEvents.${i}.descriptions`} who={`Event ${i + 2} `} idBase={`cq-e${i + 2}`} legend={`Descriptions for Event ${i + 2}`} />
          </div>
        </fieldset>
      ))}
      {listError && (
        <p className="field-error" role="alert">
          <i className="bi bi-exclamation-circle" /> {listError}
        </p>
      )}
      {fields.length < CQ_EVENTS_MAX - 1 && (
        <div className="field full">
          <button
            type="button"
            className="btn btn-ghost btn-sm qt-add"
            onClick={() =>
              append({
                id: '',
                event: '',
                eventDate: '',
                endDate: '',
                // Most events are at one place; change it when this one is not.
                location: String(f.getValues('location') ?? ''),
                descriptions: [{ id: '', label: '', quantity: 1, icon: '', notes: '' }],
              })
            }
          >
            <i className="bi bi-plus-lg" /> Add another event
          </button>
          <p className="field-hint">For a quotation that covers more than one event (for example Engagement and Wedding), each with its own descriptions.</p>
        </div>
      )}
    </>
  )
}

/** The end date of the first event: cannot be before the event date. Watches on its own. */
function EndDateField({ form }: { form: Form }) {
  const eventDate = useWatch({ control: form.control, name: 'eventDate' })
  return <TextField form={form} name="endDate" label="End date" type="date" min={eventDate || undefined} idPrefix="cq" hint="Optional" />
}

/** "Discount (%)" / "Discount (₹)": only while a discount is chosen. Watches on its own. */
function DiscountValueField({ form }: { form: Form }) {
  const discountType = useWatch({ control: form.control, name: 'discountType' })
  if (!discountType || discountType === 'NONE') return null
  return <TextField form={form} name="discountValue" label={discountType === 'PERCENT' ? 'Discount (%)' : 'Discount (₹)'} required type="number" inputMode="decimal" min={0} step={discountType === 'PERCENT' ? '1' : '0.01'} idPrefix="cq" />
}

/** What the offer comes to, and its warnings. Watches the price and offer on its own, so typing in them does not redraw the whole form. */
function OfferSummary({ form }: { form: Form }) {
  const [price, discountType, discountValue, offerText, offerValidTill, eventDate] = useWatch({ control: form.control, name: ['price', 'discountType', 'discountValue', 'offerText', 'offerValidTill', 'eventDate'] })
  const pricePaise = Math.round(Number(price) * 100) || 0
  const dv = Number(discountValue) || 0
  const offer = pricePaise
    ? cqOfferLines(pricePaise, { offerText: String(offerText ?? '').trim() || null, discountType: discountType ?? 'NONE', discountValue: cqStoredDiscount({ discountType: discountType ?? 'NONE', discountValue: dv }), offerValidTill: String(offerValidTill ?? '') || null }, todayIST())
    : null
  const validTill = String(offerValidTill ?? '')
  const expired = Boolean(validTill && validTill < todayIST() && (dv > 0 || String(offerText ?? '').trim()))
  // A warning only (saving still works): an offer valid after the event is usually a typo.
  const lateOffer = Boolean(validTill && eventDate && validTill > String(eventDate))
  return (
    <>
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
    </>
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

/**
 * The Template box in the footer: pick a template for this quotation, add one (Customize format opens on a new template,
 * so nothing that exists is replaced; the new one is picked here when it is saved) or remove the picked one.
 */
function TemplateBox({ form, formats, disabled }: { form: Form; formats: CqDefaultsDto['formats']; disabled: boolean }) {
  const confirm = useConfirm()
  const refresh = useRefreshCq()
  const current = useWatch({ control: form.control, name: 'formatId' }) as string | undefined
  const [adding, setAdding] = useState(false)
  /** The template just saved in Customize format, picked here as soon as the list has it. */
  const added = useRef<string | null>(null)
  const open = formats.find((f) => f.id === current)

  useEffect(() => {
    if (added.current && formats.some((f) => f.id === added.current)) {
      form.setValue('formatId', added.current, { shouldDirty: true })
      added.current = null
    }
  }, [formats, form])
  // The picked template was deleted (here or in Customize format): this quotation is Classic again.
  useEffect(() => {
    if (current && !formats.some((f) => f.id === current)) form.setValue('formatId', '')
  }, [current, formats, form])

  const add = () => (formats.length >= CQ_FORMATS_MAX ? toast.error(CQ_LIMIT_MESSAGE) : setAdding(true))
  const remove = () => {
    if (!open) return
    void confirm({
      title: `Remove “${open.name}”?`,
      message: 'The template is deleted for good. Quotations that use it go back to the Classic design the next time their image is made. Images already sent stay as they are.',
      confirmLabel: 'Remove',
      tone: 'danger',
      icon: 'trash',
      onConfirm: async () => {
        try {
          await api.delete(`/customer-quotations/formats/${open.id}`)
          form.setValue('formatId', '')
          await refresh()
          toast.success(`Template “${open.name}” removed`)
        } catch (err) {
          toastError(err)
          throw err
        }
      },
    })
  }

  return (
    <div className="cq-tpl">
      <label className="cq-tpl-pick">
        <span>Template</span>
        <select aria-label="Template" {...form.register('formatId')} disabled={disabled}>
          <option value="">Classic</option>
          {formats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      {open && (
        <button type="button" className="icon-btn rm-danger" onClick={remove} disabled={disabled} aria-label={`Remove template ${open.name}`} title="Remove this template">
          <i className="bi bi-trash" />
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-sm" onClick={add} disabled={disabled} aria-label="Add template" title="Add a template (opens Customize format)" data-testid="cq-add-template">
        <i className="bi bi-plus-lg" /> <span>
          Add<span className="cq-tpl-long"> template</span>
        </span>
      </button>
      {adding && <CqFormatDesigner onClose={() => setAdding(false)} startNew={{ fromId: open?.id }} onSaved={(t) => (formats.some((f) => f.id === t.id) ? form.setValue('formatId', t.id, { shouldDirty: true }) : (added.current = t.id))} />}
    </div>
  )
}

function CqFormBody({ quotation, defaults, onClose, onGenerated }: { quotation: CustomerQuotationDetailDto | null; defaults: CqDefaultsDto; onClose: () => void; onGenerated: (q: CustomerQuotationDetailDto) => void }) {
  const refresh = useRefreshCq()
  const qc = useQueryClient()
  const [saved, setSaved] = useState(quotation)
  const form = useZodForm(customerQuotationSchema, { defaultValues: initialValues(quotation, defaults) })
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'preview' | 'generate' | null>(null)
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  // A warning only (saving still works): an offer valid after the event is usually a typo.
  const warnLate = () => {
    const v = form.getValues()
    const till = String(v.offerValidTill ?? '')
    if (till && v.eventDate && till > String(v.eventDate)) toast.warning('“Offer valid till” is after the event date. Saved anyway; check the dates.')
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
          <TemplateBox form={form} formats={defaults.formats} disabled={busy !== null} />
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
            <EndDateField form={form} />
          </div>
        </fieldset>

        <fieldset className="qt-group">
          <legend>Quotation</legend>
          <div className="form-grid">
            <TextField form={form} name="title" label="Title (the “Quotation for” line)" required maxLength={120} idPrefix="cq" full />
            <Descriptions form={form} />
            <ExtraEvents form={form} />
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
            <DiscountValueField form={form} />
            <TextField form={form} name="offerValidTill" label="Offer valid till" type="date" idPrefix="cq" hint="Optional. After this date the offer is not shown." />
          </div>
          <OfferSummary form={form} />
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
