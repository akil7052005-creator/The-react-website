import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { gstinSchema, gstinStateMismatch, GSTIN_LENGTH, type TaxSettingsDto } from '@weddyzone/shared'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { z } from 'zod'
import { useMe } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { applyApiErrors, SubmitButton, TextField, useZodForm } from '../form/form'
import { Modal } from '../Modal'
import { Card, CardSkeleton, ErrorState, Toggle } from '../ui'
import { TAX_SETTINGS_KEY } from './useTaxLines'

const KEY = TAX_SETTINGS_KEY

/**
 * The small form that opens when a studio with no GSTIN tries to turn tax on (or taps Change on the one it has):
 * just the GSTIN. With "enable" it is saved and tax turns on in the same step; closing it changes nothing.
 * With "invoice" (the Create Invoice form's "Charge GST on this invoice") only the GSTIN is saved and the studio's
 * Billing setting is kept OFF, so that one invoice carries GST and the setting is not changed.
 */
export function GstinModal({ mode, onClose, onSaved }: { mode: 'enable' | 'change' | 'invoice'; onClose: () => void; onSaved: (d: TaxSettingsDto) => void }) {
  const { studio } = useMe()
  const stateCode = studio?.stateCode
  // The GSTIN must be registered in the state set in Studio details: that state decides CGST + SGST or IGST.
  const schema = useMemo(
    () =>
      z.object({ gstin: gstinSchema }).superRefine((v, ctx) => {
        const mismatch = gstinStateMismatch(v.gstin, stateCode)
        if (mismatch) ctx.addIssue({ code: 'custom', path: ['gstin'], message: mismatch })
      }),
    [stateCode],
  )
  const form = useZodForm(schema, { defaultValues: { gstin: '' } })
  const save = useMutation({
    mutationFn: (gstin: string) => api.put<TaxSettingsDto>('/settings/tax', mode === 'enable' ? { enabled: true, gstin } : mode === 'invoice' ? { enabled: false, gstin } : { gstin }),
    onSuccess: onSaved,
    onError: (e) => {
      if (!applyApiErrors(form, e)) toastError(e)
    },
  })
  const wrongState = Boolean(form.formState.errors.gstin) && gstinStateMismatch(form.watch('gstin') ?? '', stateCode) !== null
  return (
    <Modal
      open
      onClose={onClose}
      title={mode === 'change' ? 'Change your GSTIN' : 'Add your GSTIN'}
      subtitle={
        mode === 'enable'
          ? 'Tax can only be turned on with a GSTIN. Enter it once and tax turns on.'
          : mode === 'invoice'
            ? 'GST can only be charged with a GSTIN. Enter it once. Your Billing settings stay as they are.'
            : 'It is printed on the invoices you make from now on.'
      }
      icon="receipt"
      size="sm"
      busy={save.isPending}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <SubmitButton busy={save.isPending} form="tax-gstin-form" icon="check2">
            {mode === 'enable' ? 'Save and turn tax on' : mode === 'invoice' ? 'Save and charge GST on this invoice' : 'Save GSTIN'}
          </SubmitButton>
        </>
      }
    >
      <form
        id="tax-gstin-form"
        noValidate
        onSubmit={(e) => {
          e.stopPropagation()
          void form.handleSubmit((v) => save.mutate(v.gstin))(e)
        }}
      >
        <TextField form={form} name="gstin" label="GSTIN" required maxLength={GSTIN_LENGTH + 5} placeholder="e.g. 33AAAAA0000A1Z9" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus full idPrefix="tax" />
      </form>
      {wrongState && (
        <p className="muted st-note">
          <Link to="/settings/studio" onClick={onClose}>
            Open Studio details
          </Link>{' '}
          to change your state.
        </p>
      )}
    </Modal>
  )
}

/**
 * Settings → Billing & tax. "Enable tax on invoices": on when the studio has a GSTIN saved and has not turned it
 * off, off when it has none. Only invoices made after a change are affected; invoices already made stay as they are.
 */
export function TaxSettingsCard() {
  const qc = useQueryClient()
  const [asking, setAsking] = useState<'enable' | 'change' | null>(null)
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<TaxSettingsDto>('/settings/tax') })
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.put<TaxSettingsDto>('/settings/tax', { enabled }),
    onSuccess: (d) => {
      qc.setQueryData(KEY, d)
      toast.success(d.enabled ? 'Tax is on for new invoices' : 'Tax is off for new invoices')
    },
    onError: (e) => toastError(e),
  })
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  if (!q.data) return <CardSkeleton rows={3} />
  const tax = q.data
  // With a GSTIN on file the toggle flips freely. Without one, turning it on asks for the GSTIN right here.
  const flip = () => (!tax.enabled && !tax.gstin ? setAsking('enable') : save.mutate(!tax.enabled))
  const saved = (d: TaxSettingsDto) => {
    qc.setQueryData(KEY, d)
    toast.success(asking === 'enable' ? 'GSTIN saved. Tax is on for new invoices' : 'GSTIN saved')
    setAsking(null)
  }
  return (
    <Card title="Tax on invoices" subtitle="Whether new invoices show the tax lines.">
      <div className="st-toggles">
        <div className="st-toggle">
          <Toggle checked={tax.enabled} onChange={flip} disabled={save.isPending} label="Enable tax on invoices" />
          <p className="muted">
            {tax.enabled
              ? 'New invoices show the Taxable value and CGST + SGST (or IGST), worked out from the customer’s state.'
              : 'New invoices show only the total, with no tax lines.'}
          </p>
          {tax.gstin && (
            <p className="muted st-gstin">
              GSTIN on file: <strong data-testid="tax-gstin-on-file">{tax.gstin}</strong>{' '}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsking('change')}>
                Change
              </button>
            </p>
          )}
          <p className="muted st-note">Invoices you have already made are not changed.</p>
        </div>
      </div>
      {asking && <GstinModal mode={asking} onClose={() => setAsking(null)} onSaved={saved} />}
    </Card>
  )
}
