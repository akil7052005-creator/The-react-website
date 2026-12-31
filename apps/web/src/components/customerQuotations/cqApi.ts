import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CQ_FORMATS_MAX } from '@weddyzone/shared'
import type { BookingDto, CqBrandingDto, CqDefaultsDto, CqFormatDto, CqRenderData, CqRenderInfoDto, CqSuggestionDto, CustomerQuotationDetailDto, CustomerQuotationDto, Paginated } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { API_BASE } from '../../lib/env'
import { renderQuoteJpeg } from './renderQuote'

/** A customer found in the studio's bookings or customer quotations (the quotation form's Customer name / Phone). */
export interface CustomerSuggestion {
  key: string
  name: string
  phone: string
  event: string
  eventDate: string
  endDate: string | null
  location: string | null
  /** "Booking" or "Quotation MS-0001". */
  tag: string
  when: string
}

/** Bookings and customer quotations (not deleted) whose customer matches `q`; one per phone, the most recent. Empty `q`: nothing. */
export function useCustomerSuggestions(q: string): CustomerSuggestion[] {
  const on = q.length > 0
  const bookings = useQuery({ queryKey: ['cq-customers', 'bookings', q], queryFn: () => api.get<Paginated<BookingDto>>('/bookings', { search: q, limit: 8 }), enabled: on, retry: false, staleTime: 30_000 })
  const quotes = useQuery({ queryKey: ['cq-customers', 'quotations', q], queryFn: () => api.get<CqSuggestionDto[]>('/customer-quotations/suggest', { q }), enabled: on, retry: false, staleTime: 30_000 })
  if (!on) return []
  const all: CustomerSuggestion[] = [
    ...(bookings.data?.data ?? []).map((b) => ({ key: `b-${b.id}`, name: b.customerName, phone: b.phone, event: b.eventName, eventDate: b.eventDate, endDate: b.endDate ?? null, location: b.location ?? null, tag: 'Booking', when: b.createdAt })),
    ...(quotes.data ?? []).map((x) => ({ key: `q-${x.id}`, name: x.customerName, phone: x.phone, event: x.event, eventDate: x.eventDate, endDate: x.endDate, location: x.location, tag: `Quotation ${x.number}`, when: x.updatedAt })),
  ]
  const byPhone = new Map<string, CustomerSuggestion>()
  for (const s of all.sort((a, b) => b.when.localeCompare(a.when))) {
    const k = s.phone.replace(/\D/g, '').slice(-10)
    if (!byPhone.has(k)) byPhone.set(k, s)
  }
  return [...byPhone.values()].slice(0, 8)
}

/** Add booking: Draft / Sent / Accepted customer quotations without a booking that match `q` (2+ characters). */
export function useCqBookingSuggestions(q: string, enabled: boolean) {
  return useQuery({ queryKey: ['cq-booking-suggest', q], queryFn: () => api.get<CqSuggestionDto[]>('/customer-quotations/suggest', { q, forBooking: 1 }), enabled: enabled && q.length >= 2, retry: false, staleTime: 15_000 })
}

/** CUSTOMER_QUOTATIONS_ENABLED on the server (from /auth/me). Off: nothing about it is shown. */
export function useCqLive() {
  return useMeQuery({ cached: true }).data?.features.customerQuotations === true
}

/** ENQUIRY_FORMS_UI_HIDDEN (with customer quotations on): the Quotations page without "My quotations". */
export function useEnquiryFormsHidden() {
  const f = useMeQuery({ cached: true }).data?.features
  return f?.customerQuotations === true && f.enquiryFormsUiHidden === true
}

/** Shown when a studio already keeps the most templates it can (Classic is not counted). */
export const CQ_LIMIT_MESSAGE = `You can keep ${CQ_FORMATS_MAX} templates besides Classic. Delete one to add another.`

export const cqKeys = {
  all: ['customer-quotations'] as const,
  list: (q: object) => ['customer-quotations', 'list', q] as const,
  one: (id: string) => ['customer-quotations', 'one', id] as const,
  defaults: ['customer-quotations', 'defaults'] as const,
  branding: ['customer-quotations', 'branding'] as const,
  formats: ['customer-quotations', 'formats'] as const,
}

export interface CqQuery {
  page: number
  limit: number
  q?: string
  status?: string
  from?: string
  to?: string
}

export function useCqList(q: CqQuery) {
  return useQuery({ queryKey: cqKeys.list(q), queryFn: () => api.get<Paginated<CustomerQuotationDto>>('/customer-quotations', { ...q }) })
}

export function useCq(id: string | null) {
  return useQuery({ queryKey: cqKeys.one(id ?? ''), queryFn: () => api.get<CustomerQuotationDetailDto>(`/customer-quotations/${id}`), enabled: Boolean(id), staleTime: 60_000 })
}

export function useCqDefaults() {
  return useQuery({ queryKey: cqKeys.defaults, queryFn: () => api.get<CqDefaultsDto>('/customer-quotations/defaults'), staleTime: 60_000 })
}

export function useCqBranding(enabled: boolean) {
  return useQuery({ queryKey: cqKeys.branding, queryFn: () => api.get<CqBrandingDto>('/customer-quotations/branding'), enabled })
}

/** The studio's templates (Customize format), with their settings. */
export function useCqFormats(enabled = true) {
  return useQuery({ queryKey: cqKeys.formats, queryFn: () => api.get<CqFormatDto[]>('/customer-quotations/formats'), enabled })
}

export function useRefreshCq() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: cqKeys.all })
}

/** A signed file link from the API, as an absolute URL. */
export const cqFileUrl = (path: string, download = false) => `${API_BASE}${path}${download ? '?download=1' : ''}`

/** The preview JPEG of the form as it is (nothing saved): the API says what it shows, the browser draws it. */
export async function fetchPreview(body: unknown): Promise<Blob> {
  return renderQuoteJpeg(await api.post<CqRenderData>('/customer-quotations/preview', body))
}

/**
 * The saved quotation's image: the browser draws what the API says and the API keeps it (and its PDF) as a
 * new version. Nothing changed since the latest version → that one, without drawing again.
 */
export async function generateCq(id: string): Promise<CustomerQuotationDetailDto> {
  const info = await api.get<CqRenderInfoDto>(`/customer-quotations/${id}/render`)
  if (info.version !== null) return api.get<CustomerQuotationDetailDto>(`/customer-quotations/${id}`)
  const form = new FormData()
  form.append('hash', info.hash)
  form.append('image', await renderQuoteJpeg(info.data), 'quotation.jpg')
  return api.post<CustomerQuotationDetailDto>(`/customer-quotations/${id}/generate`, form)
}

export async function fetchImage(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error('The image link has expired. Close and open the quotation again.')
  return res.blob()
}

/** JPEG → PNG (clipboards take PNG). */
export async function toPng(jpeg: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(jpeg)
  const canvas = document.createElement('canvas')
  canvas.width = bmp.width
  canvas.height = bmp.height
  canvas.getContext('2d')!.drawImage(bmp, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not copy the image'))), 'image/png'))
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export async function copyImage(jpeg: Blob) {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('This browser can’t copy images')
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(jpeg) })])
}

/** Phones and tablets: the share sheet with the image attached (WhatsApp opens with it). */
export function canShareFile(file: File) {
  return typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })
}

/** wa.me digits for a +91 number. */
export const waDigits = (phone: string) => {
  const d = phone.replace(/\D/g, '')
  return d.length === 10 ? `91${d}` : d
}
