import { z } from 'zod'
import { EXPENSE_CATEGORY_NAME_MAX, EXPENSE_ITEMS_MAX, EXPENSE_NOTE_MAX, EXPENSE_PAYMENT_MODES, EXPENSE_STATUSES } from '../expenses'
import { amountSchema, dateSchema, optionalText, requiredText } from '../validators'
import { requiredId } from './common'

const emptyToUndefined = (v: unknown) => (v === '' || v === null ? undefined : v)

/** One Category / Amount / Note row. Amount is rupees (max 2 decimals); stored as paise. */
export const expenseItemSchema = z.object({
  categoryId: requiredId('a category'),
  amount: amountSchema,
  note: optionalText(EXPENSE_NOTE_MAX),
})

/** The Add / Edit expenses form: one entry with its rows, in the order they were added. */
export const expenseEntrySchema = z.object({
  customerId: requiredId('a customer'),
  /** Empty = General (no event). */
  eventId: z.preprocess(emptyToUndefined, z.uuid('Select an event').optional()).transform((v) => v ?? null),
  date: dateSchema,
  paymentMode: z.enum(EXPENSE_PAYMENT_MODES, { error: 'Choose a payment mode' }),
  status: z.enum(EXPENSE_STATUSES, { error: 'Choose Paid or Pending' }),
  items: z.array(expenseItemSchema).min(1, 'Add at least one expense').max(EXPENSE_ITEMS_MAX, `At most ${EXPENSE_ITEMS_MAX} expenses in one entry`),
})
export type ExpenseEntryInput = z.input<typeof expenseEntrySchema>
export type ExpenseEntryOutput = z.output<typeof expenseEntrySchema>

export const expenseCategorySchema = z.object({
  name: requiredText('Category name', EXPENSE_CATEGORY_NAME_MAX),
})
export type ExpenseCategoryInput = z.input<typeof expenseCategorySchema>

/** Page 1 and the summary cards: search (name or phone), status and an entry date range. */
export const expenseListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z.string().trim().max(100).optional().transform((v) => v || undefined),
  status: z.preprocess(emptyToUndefined, z.enum(EXPENSE_STATUSES).optional()),
  from: z.preprocess(emptyToUndefined, dateSchema.optional()),
  to: z.preprocess(emptyToUndefined, dateSchema.optional()),
})
export type ExpenseListQuery = z.output<typeof expenseListQuerySchema>
