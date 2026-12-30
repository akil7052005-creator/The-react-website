import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  computeInvoiceTotals,
  DEFAULT_SAC,
  GST_RATES,
  INDIAN_STATES,
  makeInvoiceSchema,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  stateName,
  toPaise,
  todayIST,
  type ClientDto,
  type InvoiceDto,
  type PaymentMethod,
} from '@weddyzone/shared'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useFieldArray, useWatch } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useMe } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { formatMoney } from '../../utils/format'
import { ClientSelectField } from '../ClientSelect'
import { EventSelectField } from '../EventSelect'
import { applyApiErrors, SelectField, SubmitButton, TextAreaField, TextField, useGuardedClose, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { Toggle } from '../ui'
import { composeNotes } from './invoiceNotes'
import { GstinModal } from './TaxSettings'
import { TAX_SETTINGS_KEY, useTaxSettings } from './useTaxLines'

const stateOptions = INDIAN_STATES.map((s) => ({ value: s.code, label: s.name, sub: `GST code ${s.code}` }))
const gstOptions = GST_RATES.map((r) => ({ value: r, label: `${r}%` }))

/** "Net 15" / "Net 30": the due date is the issue date plus that many days. */
type Terms = '15' | '30' | 'custom'
const termsOptions: { value: Terms; label: string }[] = [
  { value: '15', label: 'Net 15' },
  { value: '30', label: 'Net 30' },
  { value: 'custom', label: 'Custom' },
]
const isoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** A numbered part of the form: "1 · Who's this for". */
function FormSection({ n, title, children, className = '' }: { n: number; title: string; children: ReactNode; className?: string }) {
  return (
    <section className={`invoice-section ${className}`.trim()} aria-label={title}>
      <h3 className="invoice-section-title">
        {n} · {title}
      </h3>
      {children}
    </section>
  )
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const emptyItem = { description: '', sac: DEFAULT_SAC, qty: 1, rate: '' as unknown as number, gstRate: 18 }

export function CreateInvoiceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { studio } = useMe()
  const qc = useQueryClient()
  // Settings → Billing & tax is only the starting point: "Charge GST on this invoice" below decides this one invoice and
  // never changes that setting. Tax off: the form shows only the total, like the invoice the customer gets.
  const taxSettings = useTaxSettings(open)
  /** The switch as the user set it for this invoice; null until they touch it (then the studio's setting applies). */
  const [taxChoice, setTaxChoice] = useState<boolean | null>(null)
  const [askGstin, setAskGstin] = useState(false)
  const showTax = taxChoice ?? taxSettings.data?.enabled === true
  const [terms, setTerms] = useState<Terms>('15')
  /** How the customer can pay (optional, any number). It prints on the invoice as one "Pay by: …" line at the top of the note. */
  const [payBy, setPayBy] = useState<PaymentMethod[]>([])
  const termsRef = useRef<Terms>('15')
  useEffect(() => {
    termsRef.current = terms
  }, [terms])
  const schema = useMemo(() => makeInvoiceSchema(studio.stateCode, showTax), [studio.stateCode, showTax])
  const today = todayIST()
  const form = useZodForm(schema, {
    defaultValues: {
      clientId: '',
      eventId: '',
      issueDate: today,
      dueDate: addDays(today, 15),
      placeOfSupply: studio.stateCode ?? '',
      items: [emptyItem],
      milestones: [],
      notes: '',
    },
  })
  const items = useFieldArray({ control: form.control, name: 'items' })
  const milestones = useFieldArray({ control: form.control, name: 'milestones' })
  const watched = useWatch({ control: form.control, name: ['items', 'placeOfSupply', 'milestones'] })
  const [wItems, pos, wMilestones] = watched as [
    { qty: unknown; rate: unknown; gstRate: unknown }[],
    string,
    { amount: unknown }[],
  ]

  // Live totals with the exact maths the API uses to store the invoice.
  const totals = useMemo(() => {
    const lines = (wItems ?? []).map((i) => ({
      qty: Number(i.qty) > 0 ? Math.floor(Number(i.qty)) : 0,
      ratePaise: Number(i.rate) > 0 ? toPaise(Number(i.rate)) : 0,
      // GST off for this invoice: the line is just quantity × rate, no GST added.
      gstRate: showTax ? Number(i.gstRate) || 0 : 0,
    }))
    return computeInvoiceTotals(lines, studio.stateCode, pos || studio.stateCode || '')
  }, [wItems, pos, studio.stateCode, showTax])
  const milestoneSum = (wMilestones ?? []).reduce((s, m) => s + (Number(m.amount) > 0 ? toPaise(Number(m.amount)) : 0), 0)

  const create = useMutation({
    // What is saved is what the form shows: with GST off the lines carry no GST and the invoice has no tax lines; with GST on
    // the lines keep their SAC and GST rate. The switch only ever decides this one invoice (never the studio's setting).
    mutationFn: (body: { items: { gstRate: number }[]; notes?: string }) =>
      api.post<InvoiceDto>('/invoices', {
        ...body,
        notes: composeNotes(payBy, body.notes),
        taxEnabled: showTax,
        items: showTax ? body.items : body.items.map((it) => ({ ...it, gstRate: 0 })),
      }),
    onSuccess: (inv) => {
      toast.success(`Invoice ${inv.number} created`)
      qc.invalidateQueries({ queryKey: ['invoices'] })
      qc.invalidateQueries({ queryKey: ['invoices-summary'] })
      reset()
      onClose()
    },
    onError: (e) => applyApiErrors(form, e),
  })
  /** Back to a fresh form: dates, due-date terms and the tax switch as they start. */
  const reset = () => {
    form.reset()
    setTerms('15')
    setTaxChoice(null)
    setAskGstin(false)
    setPayBy([])
  }
  const close = useGuardedClose(form.formState.isDirty || taxChoice !== null || terms !== '15' || payBy.length > 0, () => {
    reset()
    onClose()
  })

  // Net 15 / Net 30 follow the issue date until the due date is typed in by hand: a manual edit always wins and is never overwritten.
  useEffect(() => {
    const sub = form.watch((v, { name, type }) => {
      if (type !== 'change') return
      if (name === 'dueDate') setTerms('custom')
      else if (name === 'issueDate' && termsRef.current !== 'custom' && isoDate(v.issueDate)) {
        form.setValue('dueDate', addDays(v.issueDate, Number(termsRef.current)), { shouldDirty: true, shouldValidate: true })
      }
    })
    return () => sub.unsubscribe()
  }, [form])
  const pickTerms = (t: Terms) => {
    setTerms(t)
    const issue = form.getValues('issueDate')
    if (t !== 'custom' && isoDate(issue)) form.setValue('dueDate', addDays(issue, Number(t)), { shouldDirty: true, shouldValidate: true })
  }
  /** Turning GST on without a GSTIN on file asks for it right here; turning it off needs nothing. */
  const flipTax = () => {
    if (showTax) {
      // The SAC box is hidden while GST is off: put the usual SAC back if it was left empty, so a hidden box never blocks Create.
      form.getValues('items').forEach((it, i) => {
        if (!String(it.sac ?? '').trim()) form.setValue(`items.${i}.sac`, DEFAULT_SAC)
      })
      return setTaxChoice(false)
    }
    if (taxSettings.data && !taxSettings.data.gstin) return setAskGstin(true)
    setTaxChoice(true)
  }

  const splitMilestones = () => {
    if (totals.totalPaise <= 0) return toast.info('Add line items first — milestones split the invoice total')
    const total = totals.totalPaise
    const a = Math.round(total * 0.3)
    const b = Math.round(total * 0.3)
    const c = total - a - b
    const issue = form.getValues('issueDate')
    const due = form.getValues('dueDate')
    milestones.replace([
      { label: 'Booking advance', amount: a / 100, dueDate: issue },
      { label: 'Pre-shoot', amount: b / 100, dueDate: due },
      { label: 'Final delivery', amount: c / 100, dueDate: due },
    ])
  }

  const itemsError = form.formState.errors.items?.message as string | undefined
  const milestonesError = (form.formState.errors.milestones?.message ?? form.formState.errors.milestones?.root?.message) as string | undefined
  const missingState = !studio.stateCode

  return (
    <Modal
      open={open}
      onClose={close}
      title={showTax ? 'Create GST Invoice' : 'Create Invoice'}
      subtitle={`${studio.name} · ${stateName(studio.stateCode) || 'State not set'}`}
      icon="receipt"
      size="xl"
      busy={create.isPending}
      footer={
        <>
          <span className="invoice-foot-total">
            <span>
              Total <strong>{formatMoney(totals.totalPaise)}</strong>
            </span>
            {showTax && <small data-testid="foot-tax-note">{totals.supplyType === 'INTRA' ? 'incl. CGST + SGST (intra-state)' : 'incl. IGST (inter-state)'}</small>}
          </span>
          <button className="btn btn-ghost" onClick={close} disabled={create.isPending}>
            Cancel
          </button>
          <SubmitButton busy={create.isPending} form="invoice-form" icon="check2" disabled={missingState}>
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
      <form id="invoice-form" onSubmit={form.handleSubmit((v) => create.mutate(v))} noValidate data-testid="invoice-form">
        <FormSection n={1} title="Who's this for" className="first">
          <div className="form-grid">
            <ClientSelectField form={form} name="clientId" />
            <EventSelectField form={form} name="eventId" label="Event (optional)" required={false} hint="Links the invoice to a wedding event" />
          </div>
        </FormSection>

        <FormSection n={2} title="When it's due">
          <div className="terms-pick" role="radiogroup" aria-label="Payment terms">
            {termsOptions.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={terms === o.value} className={terms === o.value ? 'on' : ''} onClick={() => pickTerms(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
          <div className="form-grid">
            <TextField form={form} name="issueDate" label="Issue date" type="date" required />
            <TextField
              form={form}
              name="dueDate"
              label="Due date"
              type="date"
              required
              min={form.watch('issueDate')}
              hint={terms !== 'custom' ? `Auto-set from 'Net ${terms}' above — edit the date directly to override` : undefined}
            />
          </div>
        </FormSection>

        {showTax ? (
          <FormSection n={3} title="Tax">
            <div className="invoice-tax-switch">
              <Toggle checked onChange={flipTax} label="Charge GST on this invoice" />
            </div>
            <div className="form-grid">
              <SelectField
                form={form}
                name="placeOfSupply"
                label="Place of supply"
                required
                options={stateOptions}
                hint={pos ? (totals.supplyType === 'INTRA' ? 'Same state as your studio → CGST + SGST' : 'Different state from your studio → IGST') : 'Where the service is provided'}
              />
            </div>
          </FormSection>
        ) : (
          // GST off for this invoice: no Tax section and no Place of supply. Only the switch stays, so it can be turned on.
          <div className="invoice-tax-switch off">
            <Toggle checked={false} onChange={flipTax} label="Charge GST on this invoice" />
          </div>
        )}

        <div className="invoice-items">
          <div className="row-between" style={{ alignItems: 'center' }}>
            <strong className="invoice-section-title">{showTax ? 4 : 3} · Line items</strong>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => items.append(emptyItem)} disabled={items.fields.length >= 50}>
              <i className="bi bi-plus-lg" /> Add row
            </button>
          </div>
          {itemsError && (
            <p className="field-error" role="alert">
              <i className="bi bi-exclamation-circle" /> {itemsError}
            </p>
          )}
          {items.fields.map((f, i) => (
            <div className={`invoice-item-row${showTax ? '' : ' no-tax'}`} key={f.id}>
              <TextField form={form} name={`items.${i}.description`} label={`Item ${i + 1}`} required maxLength={200} placeholder="Wedding day coverage" />
              {showTax && <TextField form={form} name={`items.${i}.sac`} label="SAC" required inputMode="numeric" />}
              <TextField form={form} name={`items.${i}.qty`} label="Qty" type="number" min={1} required />
              <TextField form={form} name={`items.${i}.rate`} label="Rate (₹)" type="number" min={0} step="0.01" required placeholder="100000" />
              {showTax && <SelectField form={form} name={`items.${i}.gstRate`} label="GST" required options={gstOptions} />}
              <div className="invoice-line-total">
                <span className="muted">Amount</span>
                <strong>{formatMoney(totals.lines[i]?.totalPaise ?? 0)}</strong>
              </div>
              <button type="button" className="icon-btn" onClick={() => items.remove(i)} disabled={items.fields.length === 1} aria-label={`Remove item ${i + 1}`}>
                <i className="bi bi-trash" />
              </button>
            </div>
          ))}
        </div>

        <div className="invoice-summary">
          <div className="invoice-milestones">
            <div className="pay-method">
              <strong>Payment method</strong>
              <p className="muted">Optional — how the customer can pay you.</p>
              <div className="pay-pick" role="group" aria-label="Payment method">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={payBy.includes(m)}
                    className={payBy.includes(m) ? 'on' : ''}
                    onClick={() => setPayBy((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]))}
                  >
                    {PAYMENT_METHOD_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>
            <TextAreaField form={form} name="notes" label="Note" maxLength={500} rows={2} placeholder="Anything the customer should know (optional)" />
            <div className="row-between" style={{ alignItems: 'center' }}>
              <div>
                <strong>Payment milestones</strong>
                <p className="muted">Optional — let the customer pay in parts. The parts must add up to the total.</p>
              </div>
              <div className="share-actions">
                <button type="button" className="btn btn-sm btn-ghost" onClick={splitMilestones}>
                  Split 30/30/40
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => milestones.append({ label: '', amount: '' as unknown as number, dueDate: form.getValues('dueDate') })}
                  disabled={milestones.fields.length >= 10}
                >
                  <i className="bi bi-plus-lg" /> Add
                </button>
              </div>
            </div>
            {milestones.fields.map((f, i) => (
              <div className="milestone-row" key={f.id}>
                <TextField form={form} name={`milestones.${i}.label`} label="Milestone" required maxLength={80} />
                <TextField form={form} name={`milestones.${i}.amount`} label="Amount (₹)" type="number" step="0.01" required />
                <TextField form={form} name={`milestones.${i}.dueDate`} label="Due" type="date" required />
                <button type="button" className="icon-btn" onClick={() => milestones.remove(i)} aria-label={`Remove milestone ${i + 1}`}>
                  <i className="bi bi-trash" />
                </button>
              </div>
            ))}
            {milestones.fields.length > 0 && (
              <p className={`milestone-check ${milestoneSum === totals.totalPaise ? 'ok' : 'off'}`}>
                <i className={`bi bi-${milestoneSum === totals.totalPaise ? 'check-circle-fill' : 'exclamation-circle'}`} /> Milestones {formatMoney(milestoneSum)} of{' '}
                {formatMoney(totals.totalPaise)}
              </p>
            )}
            {milestonesError && (
              <p className="field-error" role="alert">
                <i className="bi bi-exclamation-circle" /> {milestonesError}
              </p>
            )}
          </div>

          <dl className="invoice-totals" aria-live="polite">
            {showTax && (
              <>
                <div>
                  <dt>Taxable value</dt>
                  <dd>{formatMoney(totals.subtotalPaise)}</dd>
                </div>
                {totals.supplyType === 'INTRA' ? (
                  <>
                    <div>
                      <dt>CGST</dt>
                      <dd data-testid="cgst">{formatMoney(totals.cgstPaise)}</dd>
                    </div>
                    <div>
                      <dt>SGST</dt>
                      <dd data-testid="sgst">{formatMoney(totals.sgstPaise)}</dd>
                    </div>
                  </>
                ) : (
                  <div>
                    <dt>IGST</dt>
                    <dd data-testid="igst">{formatMoney(totals.igstPaise)}</dd>
                  </div>
                )}
              </>
            )}
            <div className="grand">
              <dt>{showTax ? 'Total (incl. GST)' : 'Total'}</dt>
              <dd data-testid="grand-total">{formatMoney(totals.totalPaise)}</dd>
            </div>
          </dl>
        </div>
      </form>
      {askGstin && (
        <GstinModal
          mode="invoice"
          onClose={() => setAskGstin(false)}
          onSaved={(d) => {
            // The GSTIN is saved; the studio's own setting stays as it was. Only this invoice charges GST.
            qc.setQueryData(TAX_SETTINGS_KEY, d)
            setAskGstin(false)
            setTaxChoice(true)
            toast.success('GSTIN saved. GST will be charged on this invoice')
          }}
        />
      )}
    </Modal>
  )
}

export type { ClientDto }
