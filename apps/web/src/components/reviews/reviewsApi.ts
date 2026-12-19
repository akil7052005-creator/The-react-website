import { useQuery } from '@tanstack/react-query'
import type { AdminCoupleReviewDto, AppReviewListDto, CustomerReviewListDto, PublicAppReviewsDto, PublicSiteReviewDto, ReviewSummaryDto } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'

/** REVIEWS_ENABLED on the server (from /auth/me). Off: nothing about Reviews is shown to studios or admins. */
export function useReviewsEnabled() {
  return useMeQuery({ cached: true }).data?.features.reviews === true
}

export const reviewKeys = {
  all: ['reviews'] as const,
  list: (q: object) => ['reviews', 'list', q] as const,
  summary: ['reviews', 'summary'] as const,
  projects: ['reviews', 'projects'] as const,
  settings: ['reviews', 'settings'] as const,
  admin: ['admin', 'app-reviews'] as const,
  adminCouples: ['admin', 'app-reviews', 'couples'] as const,
}

export function useReviewList(q: { page: number; limit: number; rating?: string; from?: string; to?: string }) {
  return useQuery({ queryKey: reviewKeys.list(q), queryFn: () => api.get<CustomerReviewListDto>('/reviews', q) })
}

export function useReviewSummary(enabled: boolean) {
  return useQuery({ queryKey: reviewKeys.summary, queryFn: () => api.get<ReviewSummaryDto>('/reviews/summary'), enabled, retry: false })
}

/** Photo Selection's badge: project id → stars (empty when Reviews is off). */
export function useProjectRatings(enabled: boolean) {
  return useQuery({ queryKey: reviewKeys.projects, queryFn: () => api.get<Record<string, number>>('/reviews/projects'), enabled, retry: false, staleTime: 60_000 })
}

export function useAdminAppReviews() {
  return useQuery({ queryKey: reviewKeys.admin, queryFn: () => api.get<AppReviewListDto>('/admin/app-reviews') })
}

export function useAdminCoupleReviews() {
  return useQuery({ queryKey: reviewKeys.adminCouples, queryFn: () => api.get<AdminCoupleReviewDto[]>('/admin/app-reviews/couples') })
}

export const PUBLIC_APP_REVIEWS_KEY = ['public-app-reviews'] as const

/** Public pages: null when Reviews is off (404) or anything goes wrong, so the section simply isn't shown. */
export function usePublicAppReviews() {
  return useQuery({ queryKey: PUBLIC_APP_REVIEWS_KEY, queryFn: () => api.get<PublicAppReviewsDto>('/public/app-reviews').catch(() => null), retry: false, staleTime: 5 * 60_000 })
}

export function useSiteReviews(slug: string, enabled: boolean) {
  return useQuery({
    queryKey: ['public-site-reviews', slug],
    queryFn: () => api.get<PublicSiteReviewDto[]>(`/public/sites/${encodeURIComponent(slug)}/reviews`).catch(() => null),
    enabled,
    retry: false,
  })
}
