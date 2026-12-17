import type { PlanDto, UsageMeterDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
import { limitNote, meterText } from './billing'
import { planLimitLines } from './planCopy'

// The plan rows' limits, as seeded (prisma/seed/reference.ts).
const plan = (limits: Record<string, unknown>, code = 'STARTER') => ({ code, limits }) as unknown as PlanDto
const TRIAL = plan({ eventsPerMonth: null, eventsTotal: 5, photosPerEvent: 3500, uploadGbPerMonth: null, uploadGbTotal: 500, trialDays: 14, galleryDays: 7, favourites: false })
const PRO = plan({ eventsPerMonth: null, eventsTotal: null, photosPerEvent: null, uploadGbPerMonth: null, uploadGbTotal: null, addonEvents: null, addonEventsPricePaise: 49_900, favourites: false }, 'PRO')
const VIP = plan({ eventsPerMonth: null, eventsTotal: null, fairUseEventsPerMonth: 300, photosPerEvent: null, uploadGbPerMonth: null, uploadGbTotal: null, favourites: true }, 'ALL_ACCESS')
const ist = (s: string) => new Date(`${s}+05:30`)

describe('plan cards', () => {
  it('Trial in November: 5 events in November + 5 in December, 500 GB each month', () => {
    expect(planLimitLines(TRIAL, ist('2026-11-02T10:00:00'))).toEqual([
      '5 customer events in November + 5 in December',
      'Up to 3,500 photos per event',
      '500 GB of uploads each month',
      'Customer gallery open 7 days',
      'No card needed',
      'Customers pick with a heart',
    ])
  })

  it('Trial in December: December only', () => {
    const lines = planLimitLines(TRIAL, ist('2026-12-05T10:00:00'))
    expect(lines[0]).toBe('5 customer events in December')
    expect(lines[2]).toBe('500 GB of uploads in December')
  })

  it('Trial after the offer: one allowance for the 14-day trial', () => {
    const lines = planLimitLines(TRIAL, ist('2027-02-01T10:00:00'))
    expect(lines[0]).toBe('5 customer events in total')
    expect(lines[2]).toBe('500 GB of uploads')
  })

  it('Pro: unlimited events and photos, no monthly upload line, no Face Recognition', () => {
    expect(planLimitLines(PRO)).toEqual(['Unlimited customer events', 'Unlimited photos per event', 'Customers pick with a heart'])
  })

  it('VIP: unlimited events (fair use) and photos, no monthly upload line, plus QR & Setup and Face Recognition', () => {
    expect(planLimitLines(VIP)).toEqual(['Unlimited customer events (fair use)', 'Unlimited photos per event', 'Customer favourites (tick + heart)', 'QR & Setup', 'Face Recognition'])
  })

  it('VIP with no fair-use cap says plain "Unlimited customer events"', () => {
    const uncapped = plan({ ...(VIP.limits as object), fairUseEventsPerMonth: null }, 'ALL_ACCESS')
    expect(planLimitLines(uncapped)[0]).toBe('Unlimited customer events')
  })

  it('a monthly upload limit an admin sets still shows', () => {
    const capped = plan({ ...(PRO.limits as object), uploadGbPerMonth: 500 }, 'PRO')
    expect(planLimitLines(capped)).toContain('500 GB of uploads a month (all events)')
    expect(planLimitLines(plan({ ...(VIP.limits as object), uploadGbPerMonth: 1024, photosPerEvent: 7000 }, 'ALL_ACCESS'))).toEqual(
      expect.arrayContaining(['Up to 7,000 photos per event', '1 TB of uploads a month']),
    )
  })
})

describe('usage meter', () => {
  const GB = 1024 ** 3
  const meter = (over: Partial<UsageMeterDto>): UsageMeterDto => ({
    planCode: 'STARTER',
    planName: 'Free Subscription',
    isTrial: true,
    lifetime: true,
    period: { name: 'November', next: 'December' },
    events: { used: 2, limit: 5, addon: 0 },
    uploads: { usedBytes: 12 * GB, limitBytes: 500 * GB },
    photosPerEvent: 3500,
    windowStart: '1970-01-01T00:00:00.000Z',
    resetsOn: '2026-11-30T18:30:00.000Z', // 1 Dec, 00:00 IST
    addon: null,
    favourites: false,
    blocked: false,
    warn: false,
    ...over,
  })

  it('Trial: "Events X/5 (November)", the uploads and the reset date', () => {
    expect(meterText(meter({}))).toBe('Events 2/5 (November) · Uploads 12 GB of 500 GB · resets on 1 Dec')
    expect(meterText(meter({ period: { name: 'December', next: null }, resetsOn: '2026-12-31T18:29:59.000Z' }))).toBe('Events 2/5 (December) · Uploads 12 GB of 500 GB · trial ends 31 Dec')
  })

  it('Trial: what a full period says', () => {
    const nov = meter({ events: { used: 5, limit: 5, addon: 0 }, uploads: { usedBytes: 500 * GB, limitBytes: 500 * GB } })
    expect(limitNote(nov, 'events')).toBe("You've used your 5 trial events for November. 5 more unlock on 1 Dec.")
    expect(limitNote(nov, 'uploads')).toBe("You've used your 500 GB of uploads for November. 500 GB more on 1 Dec.")
    const dec = { ...nov, period: { name: 'December', next: null }, resetsOn: '2026-12-31T18:29:59.000Z' }
    expect(limitNote(dec, 'events')).toBe("You've used your 5 trial events for December. Upgrade to Pro to keep creating events.")
    expect(limitNote(dec, 'uploads')).toBe("You've used your 500 GB of uploads for December. Upgrade to Pro to upload more.")
  })

  it('Pro reads as before', () => {
    const pro = meter({ planCode: 'PRO', planName: 'Pro', isTrial: false, lifetime: false, period: null, events: { used: 7, limit: 10, addon: 0 }, uploads: { usedBytes: 320 * GB, limitBytes: 500 * GB }, resetsOn: '2026-12-08T04:30:00.000Z' })
    expect(meterText(pro)).toBe('Events 7/10 · Uploads 320 GB of 500 GB · resets on 8 Dec')
    expect(limitNote(pro, 'events')).toBe("You've used all your events this month.")
  })
})
