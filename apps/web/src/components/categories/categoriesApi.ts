import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { StudioCategoryDto } from '@weddyzone/shared'
import { useMeQuery } from '../../auth/AuthProvider'
import { api } from '../../lib/api'

// Shared categories (SHARED_CATEGORIES_ENABLED). Everything here is unused while it is off.

/** SHARED_CATEGORIES_ENABLED on the server (from /auth/me). Off: nothing about it is shown. */
export function useSharedCategoriesLive() {
  return useMeQuery({ cached: true }).data?.features.sharedCategories === true
}

export const categoryKeys = { all: ['studio-categories'] as const }

/** The studio's one category list (Captain first). Not asked for while the feature is off. */
export function useStudioCategories() {
  const live = useSharedCategoriesLive()
  return useQuery({ queryKey: categoryKeys.all, queryFn: () => api.get<StudioCategoryDto[]>('/categories'), enabled: live })
}

/** Add / rename / delete. Each reloads the list, so every form that shows it changes at once. */
export function useCategoryActions() {
  const qc = useQueryClient()
  const reloaded = async <T>(r: T): Promise<T> => {
    await qc.invalidateQueries({ queryKey: categoryKeys.all })
    return r
  }
  return {
    add: (name: string) => api.post<StudioCategoryDto>('/categories', { name }).then(reloaded),
    rename: (id: string, name: string) => api.patch<StudioCategoryDto>(`/categories/${id}`, { name }).then(reloaded),
    remove: (id: string) => api.delete<StudioCategoryDto[]>(`/categories/${id}`).then(reloaded),
  }
}
