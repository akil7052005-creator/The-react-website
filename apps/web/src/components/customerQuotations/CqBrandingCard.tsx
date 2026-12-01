import { useMutation } from '@tanstack/react-query'
import { CQ_DEFAULT_BRAND, cqBrandingSchema, type CqBrandingDto, type CqBrandingInput } from '@weddyzone/shared'
import { useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import { applyApiErrors, FieldShell, SubmitButton, TextField, useZodForm } from '../form/form'
import { Card, CardSkeleton, ErrorState } from '../ui'
import { useCqBranding, useCqLive, useRefreshCq } from './cqApi'

function BrandingForm({ b }: { b: CqBrandingDto }) {
  const refresh = useRefreshCq()
  const form = useZodForm(cqBrandingSchema, { defaultValues: { tagline: b.tagline ?? '', brandColour: b.brandColour, contactName: b.contactName ?? '', contactRole: b.contactRole ?? '' } satisfies CqBrandingInput })
  const colour = useWatch({ control: form.control, name: 'brandColour' }) as string | undefined
  const valid = /^#[0-9a-fA-F]{6}$/.test(colour ?? '')
  const save = useMutation({
    mutationFn: (v: unknown) => api.put<CqBrandingDto>('/customer-quotations/branding', v),
    onSuccess: async (r) => {
      form.reset({ tagline: r.tagline ?? '', brandColour: r.brandColour, contactName: r.contactName ?? '', contactRole: r.contactRole ?? '' })
      await refresh()
      toast.success('Quotation details saved')
    },
    onError: (e) => applyApiErrors(form, e),
  })
  return (
    <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} data-testid="cq-branding">
      <div className="form-grid">
        <TextField form={form} name="tagline" label="Tagline" maxLength={120} idPrefix="cqb" full placeholder="e.g. Capturing your special moments…" />
        <FieldShell label="Brand colour" htmlFor="cqb-brandColour" hint="Used for the quotation image (dark parts; lighter tints are made from it).">
          <div className="cq-colour">
            <input type="color" aria-label="Pick the brand colour" value={valid ? colour : CQ_DEFAULT_BRAND} onChange={(e) => form.setValue('brandColour', e.target.value.toUpperCase(), { shouldDirty: true, shouldValidate: true })} />
            <input id="cqb-brandColour" maxLength={7} {...form.register('brandColour')} />
          </div>
        </FieldShell>
        <TextField form={form} name="contactName" label="Contact person" maxLength={80} idPrefix="cqb" hint="Shown in the quotation footer." />
        <TextField form={form} name="contactRole" label="Contact role" maxLength={60} idPrefix="cqb" placeholder="e.g. Owner" />
      </div>
      <div className="st-actions">
        <SubmitButton busy={save.isPending} disabled={!form.formState.isDirty} icon="check2">
          Save
        </SubmitButton>
      </div>
    </form>
  )
}

/** Settings → Studio details: the customer quotation image's tagline, colour and contact (only when the feature is on). */
export function CqBrandingCard() {
  const live = useCqLive()
  const q = useCqBranding(live)
  if (!live) return null
  return (
    <Card title="Quotation image">
      <p className="field-hint">For customer quotations sent as an image. The logo, studio name, phone, email and website above are used too.</p>
      {q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data ? <BrandingForm b={q.data} /> : <CardSkeleton rows={3} />}
    </Card>
  )
}
