import { describe, expect, it } from 'vitest'
import { reportJobs, reportQuerySchema, reportSlots } from './reports'

describe('report chart slots', () => {
  it('a month is days, a quarter is weeks, a year is months', () => {
    const month = reportSlots('2026-12-01', '2026-12-31')
    expect([month.step, month.slots.length]).toEqual(['day', 31])
    const quarter = reportSlots('2026-01-01', '2026-03-31')
    expect([quarter.step, quarter.slots.length, quarter.slots.at(-1)!.to]).toEqual(['week', 13, '2026-03-31'])
    const year = reportSlots('2026-01-01', '2026-12-31')
    expect([year.step, year.slots.length]).toEqual(['month', 12])
    expect(year.slots[1]).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  })

  it('the slots cover the dates asked for, no more and no less', () => {
    const { slots } = reportSlots('2026-01-15', '2026-06-10')
    expect([slots[0], slots.at(-1)]).toEqual([
      { from: '2026-01-15', to: '2026-01-31' },
      { from: '2026-06-01', to: '2026-06-10' },
    ])
  })

  it('refuses a date that is not a date, and takes an empty one as open', () => {
    expect(reportQuerySchema.parse({ from: '', to: '2026-01-31' })).toEqual({ to: '2026-01-31' })
    expect(reportQuerySchema.safeParse({ from: 'last week' }).success).toBe(false)
  })
})

describe('which booking or event money belongs to', () => {
  const job = reportJobs(
    [
      { id: 'b1', phone: '+919840011111', from: '2026-03-10', to: '2026-03-11' },
      { id: 'b2', phone: '+919840022222', from: '2026-04-01', to: '2026-04-01' },
      { id: 'b3', phone: '+919840022222', from: '2026-05-01', to: '2026-05-01' },
    ],
    [
      { id: 'wedding', phone: '9840011111', date: '2026-03-11' },
      { id: 'party', phone: '9840022222', date: '2026-06-01' },
    ],
  )

  it('a booking invoice belongs to its booking', () => {
    expect(job({ phone: 'x', bookingId: 'b2' })).toBe('booking:b2')
    // Its booking was deleted: no row, even though this customer has exactly one other booking.
    expect(job({ phone: '9840011111', bookingId: 'gone' })).toBeNull()
  })

  it('an event on a booking’s dates, same customer, is that booking; any other event stands alone', () => {
    expect(job({ phone: '9840011111', eventId: 'wedding' })).toBe('booking:b1')
    expect(job({ phone: '9840022222', eventId: 'party' })).toBe('event:party')
  })

  it('with no event, only a customer with exactly one booking is matched', () => {
    expect(job({ phone: '98400 11111' })).toBe('booking:b1')
    expect(job({ phone: '9840022222' })).toBeNull()
    expect(job({ phone: '9000000000' })).toBeNull()
  })
})
