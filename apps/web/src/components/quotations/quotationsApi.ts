import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Paginated, QuotationDefaultsDto, QuotationDto, QuotationResponseDto, QuotationSuggestionDto } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'
import { appLinks } from '../../lib/env'

/** QUOTATIONS_ENABLED on the server (from /auth/me). Off: nothing about Quotations is shown. */
export function useQuotationsLive() {
  return useMeQuery({ cached: true }).data?.features.quotations === true
}

export const quotationKeys = {
  all: ['quotations'] as const,
  list: ['quotations', 'list'] as const,
  defaults: ['quotations', 'defaults'] as const,
  responses: (q: object) => ['quotations', 'responses', q] as const,
  response: (id: string) => ['quotations', 'response', id] as const,
  search: (q: string) => ['quotations', 'search', q] as const,
}

export function useQuotations() {
  return useQuery({ queryKey: quotationKeys.list, queryFn: () => api.get<QuotationDto[]>('/quotations') })
}

export function useQuotationDefaults() {
  return useQuery({ queryKey: quotationKeys.defaults, queryFn: () => api.get<QuotationDefaultsDto>('/quotations/defaults'), staleTime: 60_000 })
}

export interface ResponseQuery {
  page: number
  limit: number
  q?: string
  status?: string
  quotationId?: string
  from?: string
  to?: string
}

export function useQuotationResponses(q: ResponseQuery) {
  return useQuery({ queryKey: quotationKeys.responses(q), queryFn: () => api.get<Paginated<QuotationResponseDto>>('/quotation-responses', { ...q }) })
}

export function useQuotationResponse(id: string | undefined) {
  return useQuery({ queryKey: quotationKeys.response(id ?? ''), queryFn: () => api.get<QuotationResponseDto>(`/quotation-responses/${id}`), enabled: Boolean(id) })
}

/** Add booking's suggestions (2+ characters; nothing while Quotations is off). */
export function useQuotationSuggestions(q: string, enabled: boolean) {
  const text = q.trim()
  return useQuery({
    queryKey: quotationKeys.search(text),
    queryFn: ({ signal }) => api.get<QuotationSuggestionDto[]>('/quotation-responses/search', { q: text }, signal),
    enabled: enabled && text.length >= 2,
    staleTime: 15_000,
    retry: false,
  })
}

export function useRefreshQuotations() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: quotationKeys.all })
}

/** The public link customers open: https://www.wedmanage.com/q/<token> (VITE_PUBLIC_APP_URL when set). */
export const quotationLink = (token: string) => `${appLinks.origin ?? window.location.origin}/q/${token}`

/** Links a booking saved from a response; the response becomes Booked. */
export function linkQuotationBooking(responseId: string, bookingId: string) {
  return api.post<QuotationResponseDto>(`/quotation-responses/${responseId}/link`, { bookingId })
}

/** "+91 98765 43210" */
export function phoneLabel(phone: string) {
  const d = phone.replace(/^\+91/, '')
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : phone
}

/** wa.me digits ("919876543210") for a stored +91 number, or null. */
export function waDigits(phone: string | null | undefined) {
  const d = (phone ?? '').replace(/\D/g, '')
  if (d.length === 10) return `91${d}`
  if (d.length === 12 && d.startsWith('91')) return d
  return null
}
