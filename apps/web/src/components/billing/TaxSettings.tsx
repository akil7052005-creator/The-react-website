import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { TaxSettingsDto } from '@weddyzone/shared'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { toastError } from '../../lib/query'
import { Card, CardSkeleton, ErrorState, Toggle } from '../ui'

const KEY = ['settings', 'tax'] as const

/**
 * Settings → Billing & tax. "Enable tax on invoices": on when the studio has a GSTIN saved and has not turned it
 * off, off when it has none. Only invoices made after a change are affected; invoices already made stay as they are.
 */
export function TaxSettingsCard() {
  const qc = useQueryClient()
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
  const flip = () => {
    if (!tax.enabled && !tax.gstin) return toast.error('Add your GSTIN to turn tax on')
    save.mutate(!tax.enabled)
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
          <p className="muted st-note">Invoices you have already made are not changed.</p>
        </div>
      </div>
    </Card>
  )
}
