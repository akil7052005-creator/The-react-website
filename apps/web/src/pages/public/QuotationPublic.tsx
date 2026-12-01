import { formatINR, quotationResponseSchema, type PublicQuotationDto, type QuotationContactDto, type QuotationSubmitResultDto } from '@weddyzone/shared'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Controller } from 'react-hook-form'
import { useParams } from 'react-router-dom'
import { applyApiErrors, TextField, useZodForm } from '../../components/form/form'
import { phoneLabel, waDigits } from '../../components/quotations/quotationsApi'
import { Spinner } from '../../components/ui'
import { api, isApiError } from '../../lib/api'
import NotFound from '../NotFound'

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
const websiteHref = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w}`)

function ContactFooter({ c }: { c: QuotationContactDto }) {
  const wa = waDigits(c.phone)
  if (!c.name && !c.phone && !c.email && !c.website) return null
  return (
    <footer className="qp-contact" aria-labelledby="qp-contact-title">
      <h2 id="qp-contact-title">Want to talk to us?</h2>
      {c.name && (
        <p className="qp-contact-name">
          <strong>{c.name}</strong>
          {c.role && <span> · {c.role}</span>}
        </p>
      )}
      <ul className="qp-contact-list">
        {c.phone && (
          <li>
            <i className="bi bi-telephone" aria-hidden="true" /> {phoneLabel(c.phone)}
          </li>
        )}
        {c.email && (
          <li>
            <i className="bi bi-envelope" aria-hidden="true" /> <a href={`mailto:${c.email}`}>{c.email}</a>
          </li>
        )}
        {c.website && (
          <li>
            <i className="bi bi-globe2" aria-hidden="true" />{' '}
            <a href={websiteHref(c.website)} target="_blank" rel="noopener noreferrer">
              {c.website.replace(/^https?:\/\//i, '')}
            </a>
          </li>
        )}
      </ul>
      {c.phone && (
        <div className="qp-contact-btns">
          <a className="qp-btn qp-btn-ghost" href={`tel:${c.phone}`}>
            <i className="bi bi-telephone" aria-hidden="true" /> Call
          </a>
          {wa && (
            <a className="qp-btn qp-btn-wa" href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">
              <i className="bi bi-whatsapp" aria-hidden="true" /> WhatsApp
            </a>
          )}
        </div>
      )}
    </footer>
  )
}

type Live = Extract<PublicQuotationDto, { available: true }>

function QuotationForm({ token, q }: { token: string; q: Live }) {
  const form = useZodForm(quotationResponseSchema, { defaultValues: { name: '', phone: '', event: '', location: '', eventDate: '', endDate: '', serviceIds: [] } })
  const [done, setDone] = useState<string | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const eventDate = form.watch('eventDate')
  const servicesError = form.formState.errors.serviceIds?.message ?? (form.formState.errors.serviceIds as { root?: { message?: string } } | undefined)?.root?.message

  const submit = form.handleSubmit(async (v) => {
    setSubmitError(null)
    try {
      const r = await api.post<QuotationSubmitResultDto>(`/public/q/${encodeURIComponent(token)}/responses`, v)
      setDone(r.message)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) {
      const mapped = applyApiErrors(form, e, { toast: false })
      if (!mapped) setSubmitError(isApiError(e) ? e.message : 'Could not send. Please try again.')
    }
  })

  if (done)
    return (
      <section className="qp-card qp-thanks" role="status" data-testid="qp-thanks">
        <i className="bi bi-check-circle-fill" aria-hidden="true" />
        <h2>{done}</h2>
      </section>
    )

  return (
    <form className="qp-form" noValidate onSubmit={submit} data-testid="qp-form">
      <section className="qp-card" aria-labelledby="qp-details-title">
        <h2 id="qp-details-title">Your details</h2>
        <div className="qp-fields">
          <TextField form={form} name="name" label="Name" required maxLength={80} idPrefix="qp" autoComplete="name" />
          <TextField form={form} name="phone" label="Phone number" required type="tel" inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" idPrefix="qp" hint="10-digit mobile number" />
          <TextField form={form} name="event" label="Event" required maxLength={80} idPrefix="qp" placeholder="e.g. Wedding" />
          <TextField form={form} name="location" label="Event location" required maxLength={120} idPrefix="qp" placeholder="e.g. Chennai" />
          <TextField form={form} name="eventDate" label="Event date" required type="date" min={today()} idPrefix="qp" />
          <TextField form={form} name="endDate" label="End date" type="date" min={eventDate || today()} idPrefix="qp" hint="Optional, for events over more than one day" />
        </div>
      </section>

      <section className="qp-card" aria-labelledby="qp-services-title">
        <h2 id="qp-services-title">
          Choose what you need{' '}
          <span className="req" aria-hidden="true">
            *
          </span>
        </h2>
        <Controller
          control={form.control}
          name="serviceIds"
          render={({ field }) => {
            const value = (field.value ?? []) as string[]
            return (
              <div role="group" aria-labelledby="qp-services-title" aria-describedby={servicesError ? 'qp-services-error' : undefined} className="qp-services">
                {q.services.map((s) => {
                  const checked = value.includes(s.id)
                  return (
                    <label key={s.id} className={`qp-check${checked ? ' on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => field.onChange(checked ? value.filter((x) => x !== s.id) : [...value, s.id])}
                        onBlur={field.onBlur}
                        ref={value.length === 0 && s === q.services[0] ? field.ref : undefined}
                      />
                      <span>{s.label}</span>
                    </label>
                  )
                })}
              </div>
            )
          }}
        />
        {servicesError && (
          <p className="field-error" id="qp-services-error" role="alert">
            <i className="bi bi-exclamation-circle" /> {servicesError}
          </p>
        )}
      </section>

      {q.items.length > 0 && (
        <section className="qp-card" aria-labelledby="qp-items-title" data-testid="qp-items">
          <h2 id="qp-items-title">Items to be delivered</h2>
          <ul className="qp-items">
            {q.items.map((i) => (
              <li key={i}>
                <i className="bi bi-check2" aria-hidden="true" /> {i}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="qp-card qp-total" aria-label="Total">
        <span>Total</span>
        {q.finalPricePaise < q.pricePaise ? (
          <p>
            <s aria-label={`Original price ${formatINR(q.pricePaise)}`}>{formatINR(q.pricePaise)}</s> <strong data-testid="qp-final">{formatINR(q.finalPricePaise)}</strong>
          </p>
        ) : (
          <p>
            <strong data-testid="qp-final">{formatINR(q.pricePaise)}</strong>
          </p>
        )}
      </section>

      {submitError && (
        <p className="qp-error" role="alert">
          <i className="bi bi-exclamation-triangle" aria-hidden="true" /> {submitError}
        </p>
      )}
      <button type="submit" className="qp-btn qp-btn-primary qp-submit" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? <Spinner size={16} /> : <i className="bi bi-send" aria-hidden="true" />} Submit
      </button>
    </form>
  )
}

/** /q/<token>: the customer's quotation form (no login). */
export default function QuotationPublic() {
  const { token = '' } = useParams()
  const q = useQuery({ queryKey: ['public-quotation', token], queryFn: () => api.get<PublicQuotationDto>(`/public/q/${encodeURIComponent(token)}`), retry: false, refetchOnWindowFocus: false })
  const page = q.data ?? null
  const missing = isApiError(q.error) && q.error.status === 404
  const failed = q.isError && !missing
  const load = () => void q.refetch()

  useEffect(() => {
    if (page) document.title = page.available ? `${page.title} · ${page.studioName}` : page.studioName
  }, [page])

  if (missing) return <NotFound />
  return (
    <div className="qp-page">
      <main className="qp-main">
        {failed ? (
          <section className="qp-card qp-center" role="alert">
            <p>We couldn’t load this quotation. Check your connection and try again.</p>
            <button type="button" className="qp-btn qp-btn-primary" onClick={load}>
              Try again
            </button>
          </section>
        ) : !page ? (
          <div className="qp-center">
            <Spinner size={28} label="Loading the quotation" />
          </div>
        ) : !page.available ? (
          <>
            <header className="qp-head">
              <h1>{page.studioName}</h1>
            </header>
            <section className="qp-card qp-center" data-testid="qp-unavailable">
              <i className="bi bi-file-earmark-x" aria-hidden="true" />
              <p>This quotation is no longer available.</p>
            </section>
          </>
        ) : (
          <>
            <header className="qp-head">
              <h1>{page.studioName}</h1>
              <p className="qp-title">
                Quotation for: <strong>{page.title}</strong>
              </p>
              {(page.discountLabel || page.offerText) && (
                <p className="qp-offer" data-testid="qp-offer">
                  <i className="bi bi-tag-fill" aria-hidden="true" /> {[page.discountLabel, page.offerText].filter(Boolean).join(' · ')}
                </p>
              )}
            </header>
            <QuotationForm token={token} q={page} />
            <ContactFooter c={page.contact} />
          </>
        )}
      </main>
    </div>
  )
}
