import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { ExpenseCategoryDto, ExpenseEntryDetailDto, ExpenseEventRef } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { formatDate } from '../../utils/format'

/** Everything under ['expenses'] is refreshed after any add, edit or delete. */
export const EXPENSES_KEY = ['expenses'] as const
export const CATEGORIES_KEY = ['expenses', 'categories'] as const

export const refreshExpenses = (qc: QueryClient) => qc.invalidateQueries({ queryKey: EXPENSES_KEY })

export function useExpenseCategories() {
  return useQuery({ queryKey: CATEGORIES_KEY, queryFn: () => api.get<ExpenseCategoryDto[]>('/expenses/categories') })
}

export function useCustomerEvents(customerId: string | null | undefined) {
  return useQuery({
    queryKey: ['expenses', 'customer-events', customerId],
    queryFn: () => api.get<ExpenseEventRef[]>(`/expenses/customers/${customerId}/events`),
    enabled: Boolean(customerId),
  })
}

export function useExpenseEntry(id: string | null) {
  return useQuery({ queryKey: ['expenses', 'entry', id], queryFn: () => api.get<ExpenseEntryDetailDto>(`/expenses/entries/${id}`), enabled: Boolean(id) })
}

export function useRefreshExpenses() {
  const qc = useQueryClient()
  return () => refreshExpenses(qc)
}

/** "Reception · 23 Nov 2026", or "General" for an entry without an event. */
export const eventLabel = (e: ExpenseEventRef | null) => (e ? `${e.title} · ${formatDate(e.date)}` : 'General')
