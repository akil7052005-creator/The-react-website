import { describe, expect, it } from 'vitest'
import { formatIstTime12h, formatTime12h, minuteOptions, nextFullHourIST, to12h, to24h } from './time12h'

describe('12-hour ↔ 24-hour', () => {
  it('12-hour → 24-hour, including midnight and noon', () => {
    expect(to24h({ hour: 12, minute: 0, period: 'AM' })).toBe('00:00')
    expect(to24h({ hour: 12, minute: 5, period: 'AM' })).toBe('00:05')
    expect(to24h({ hour: 1, minute: 0, period: 'AM' })).toBe('01:00')
    expect(to24h({ hour: 11, minute: 59, period: 'AM' })).toBe('11:59')
    expect(to24h({ hour: 12, minute: 0, period: 'PM' })).toBe('12:00')
    expect(to24h({ hour: 3, minute: 30, period: 'PM' })).toBe('15:30')
    expect(to24h({ hour: 11, minute: 59, period: 'PM' })).toBe('23:59')
    expect(() => to24h({ hour: 0, minute: 0, period: 'AM' })).toThrow()
    expect(() => to24h({ hour: 13, minute: 0, period: 'PM' })).toThrow()
    expect(() => to24h({ hour: 5, minute: 60, period: 'PM' })).toThrow()
  })

  it('24-hour → 12-hour, including midnight and noon', () => {
    expect(to12h('00:00')).toEqual({ hour: 12, minute: 0, period: 'AM' })
    expect(to12h('00:05')).toEqual({ hour: 12, minute: 5, period: 'AM' })
    expect(to12h('09:00')).toEqual({ hour: 9, minute: 0, period: 'AM' })
    expect(to12h('12:00')).toEqual({ hour: 12, minute: 0, period: 'PM' })
    expect(to12h('15:30')).toEqual({ hour: 3, minute: 30, period: 'PM' })
    expect(to12h('23:59')).toEqual({ hour: 11, minute: 59, period: 'PM' })
    expect(to12h('24:00')).toBeNull()
    expect(to12h('')).toBeNull()
    expect(to12h(null)).toBeNull()
  })

  it('round-trips every minute of the day', () => {
    for (let m = 0; m < 24 * 60; m++) {
      const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      expect(to24h(to12h(v)!)).toBe(v)
    }
  })

  it('shows times as 3:30 PM, never 15:30', () => {
    expect(formatTime12h('15:30')).toBe('3:30 PM')
    expect(formatTime12h('09:00')).toBe('9:00 AM')
    expect(formatTime12h('00:05')).toBe('12:05 AM')
    expect(formatTime12h('12:00')).toBe('12:00 PM')
    expect(formatTime12h('23:59')).toBe('11:59 PM')
    expect(formatIstTime12h('2026-11-22T10:00:00.000Z')).toBe('3:30 PM') // 15:30 India
    expect(formatIstTime12h(new Date('2026-11-22T18:30:00.000Z'))).toBe('12:00 AM') // midnight India
  })
})

describe('time picker helpers', () => {
  it('the default is the next full hour in India (and rolls over midnight)', () => {
    expect(nextFullHourIST(new Date('2026-11-22T09:01:00.000Z'))).toEqual({ date: '2026-11-22', time: '15:00' }) // 2:31 PM → 3:00 PM
    expect(nextFullHourIST(new Date('2026-11-22T08:30:00.000Z'))).toEqual({ date: '2026-11-22', time: '15:00' }) // 2:00 PM → 3:00 PM
    expect(nextFullHourIST(new Date('2026-11-22T18:00:00.000Z'))).toEqual({ date: '2026-11-23', time: '00:00' }) // 11:30 PM → 12:00 AM
  })

  it('minutes in 5-minute steps, keeping an existing odd minute', () => {
    expect(minuteOptions()).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55])
    expect(minuteOptions(30)).toHaveLength(12)
    expect(minuteOptions(37)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 37, 40, 45, 50, 55])
  })
})
