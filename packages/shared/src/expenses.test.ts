import { describe, expect, it } from 'vitest'
import { expenseCategoryKey, expenseEntryTotal, expenseTotals } from './expenses'
import { expenseEntrySchema } from './schemas/expenses'

describe('expense totals', () => {
  it('an entry total is the sum of its items (paise)', () => {
    expect(expenseEntryTotal([{ amountPaise: 500000 }, { amountPaise: 320000 }, { amountPaise: 300000 }])).toBe(1120000)
    expect(expenseEntryTotal([])).toBe(0)
  })

  it('a customer grand total adds every entry: ₹11,200 yesterday + ₹24,800 today = ₹36,000', () => {
    const t = expenseTotals([
      { totalPaise: 1120000, status: 'PAID' },
      { totalPaise: 2480000, status: 'PAID' },
    ])
    expect(t).toEqual({ totalPaise: 3600000, paidPaise: 3600000, pendingPaise: 0, status: 'PAID' })
  })

  it('any pending entry makes the customer Pending, with the pending amount', () => {
    const t = expenseTotals([
      { totalPaise: 2000000, status: 'PAID' },
      { totalPaise: 1600000, status: 'PENDING' },
    ])
    expect(t).toEqual({ totalPaise: 3600000, paidPaise: 2000000, pendingPaise: 1600000, status: 'PENDING' })
  })

  it('no entries: nothing owed and no status', () => {
    expect(expenseTotals([])).toEqual({ totalPaise: 0, paidPaise: 0, pendingPaise: 0, status: null })
  })
})

describe('expense form rules', () => {
  const base = { customerId: '3f2b8c1e-5d4a-4e7b-9c1d-2a6f8e0b4c3d', date: '2026-11-27', paymentMode: 'UPI', status: 'PAID' }
  const cat = '7a1e9d2c-4b3f-4a8e-b6c5-1d0f2e3a4b5c'

  it('keeps rows in order; empty event = General; amounts must be > 0', () => {
    const ok = expenseEntrySchema.parse({ ...base, eventId: '', items: [{ categoryId: cat, amount: '5000' }, { categoryId: cat, amount: 3200.5, note: ' Cab ' }] })
    expect(ok.eventId).toBeNull()
    expect(ok.items.map((i) => i.amount)).toEqual([5000, 3200.5])
    expect(ok.items[1].note).toBe('Cab')
    expect(expenseEntrySchema.safeParse({ ...base, items: [{ categoryId: cat, amount: 0 }] }).success).toBe(false)
    expect(expenseEntrySchema.safeParse({ ...base, items: [{ categoryId: cat, amount: -5 }] }).success).toBe(false)
    expect(expenseEntrySchema.safeParse({ ...base, items: [] }).success).toBe(false)
    expect(expenseEntrySchema.safeParse({ ...base, items: [{ categoryId: cat, amount: 10, note: 'x'.repeat(201) }] }).success).toBe(false)
  })

  it('category names are unique by trimmed, lower-case name', () => {
    expect(expenseCategoryKey('  Drone   Pilot ')).toBe(expenseCategoryKey('drone pilot'))
  })
})
