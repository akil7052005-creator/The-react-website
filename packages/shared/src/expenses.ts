// Expenses: event costs (photographer salaries, travel, food…) per customer and event. Money is in
// integer paise. The totals below are the single definition used by the API (and its tests).

export const EXPENSE_PAYMENT_MODES = ['UPI', 'CASH', 'BANK_TRANSFER'] as const
export type ExpensePaymentMode = (typeof EXPENSE_PAYMENT_MODES)[number]
export const EXPENSE_PAYMENT_MODE_LABELS: Record<ExpensePaymentMode, string> = { UPI: 'UPI', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' }

export const EXPENSE_STATUSES = ['PAID', 'PENDING'] as const
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number]
export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = { PAID: 'Paid', PENDING: 'Pending' }

/** Every studio starts with these (they can't be deleted). */
export const DEFAULT_EXPENSE_CATEGORIES = ['Photographer salary', 'Travel', 'Food', 'Stay', 'Equipment rental', 'Album printing', 'Other'] as const

export const EXPENSE_NOTE_MAX = 200
export const EXPENSE_CATEGORY_NAME_MAX = 60
export const EXPENSE_ITEMS_MAX = 50
export const EXPENSE_ATTACHMENT_MAX_MB = 5
export const EXPENSE_ATTACHMENTS_MAX = 10

/** The key a category name is unique by: trimmed, single spaces, lower case. */
export const expenseCategoryKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** One entry's total: the sum of its items. */
export function expenseEntryTotal(items: readonly { amountPaise: number }[]): number {
  return items.reduce((sum, i) => sum + i.amountPaise, 0)
}

export interface ExpenseTotals {
  /** All entries. */
  totalPaise: number
  paidPaise: number
  pendingPaise: number
  /** PENDING when any entry is pending, else PAID (null with no entries). */
  status: ExpenseStatus | null
}

/** A customer's grand total, paid and pending amounts and status, from their (not deleted) entries. */
export function expenseTotals(entries: readonly { totalPaise: number; status: ExpenseStatus }[]): ExpenseTotals {
  let paidPaise = 0
  let pendingPaise = 0
  for (const e of entries) {
    if (e.status === 'PENDING') pendingPaise += e.totalPaise
    else paidPaise += e.totalPaise
  }
  const status: ExpenseStatus | null = entries.length === 0 ? null : entries.some((e) => e.status === 'PENDING') ? 'PENDING' : 'PAID'
  return { totalPaise: paidPaise + pendingPaise, paidPaise, pendingPaise, status }
}

// ---------------------------------------------------------------- API shapes

export interface ExpenseCategoryDto {
  id: string
  name: string
  isDefault: boolean
  /** Items using it (a used category can't be deleted). */
  usedCount: number
}

export interface ExpenseEventRef {
  id: string
  title: string
  date: string
}

/** Page 1: one customer with at least one expense entry. */
export interface ExpenseCustomerRowDto {
  customer: { id: string; name: string; phone: string }
  /** The customer's latest event by event date (any event, with or without expenses). */
  latestEvent: ExpenseEventRef | null
  status: ExpenseStatus
  totalPaise: number
  pendingPaise: number
  entryCount: number
}

export interface ExpenseSummaryDto {
  totalPaise: number
  paidPaise: number
  pendingPaise: number
  entryCount: number
}

export interface ExpenseAttachmentDto {
  id: string
  fileName: string
  fileUrl: string
  mimeType: string
  uploadedAt: string
}

export interface ExpenseItemDto {
  id: string
  position: number
  category: { id: string; name: string }
  amountPaise: number
  note: string | null
}

export interface ExpenseEntryDto {
  id: string
  customerId: string
  event: ExpenseEventRef | null
  date: string
  paymentMode: ExpensePaymentMode
  status: ExpenseStatus
  totalPaise: number
  itemCount: number
  createdAt: string
  updatedAt: string
}

export interface ExpenseEntryDetailDto extends ExpenseEntryDto {
  customer: { id: string; name: string; phone: string }
  items: ExpenseItemDto[]
  attachments: ExpenseAttachmentDto[]
}

/** Page 2: a customer's entries (oldest first) and the grand total, worked out by the server. */
export interface ExpenseCustomerDetailDto {
  customer: { id: string; name: string; phone: string; eventCount: number }
  entries: ExpenseEntryDto[]
  totals: ExpenseTotals
}
