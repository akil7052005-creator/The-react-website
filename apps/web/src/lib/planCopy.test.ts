import type { PlanDto, UsageMeterDto } from '@weddyzone/shared'
import { describe, expect, it } from 'vitest'
import { limitNote, meterText } from './billing'
import { planCardLines, planLimitLines } from './planCopy'

// The plan rows' limits, as seeded (prisma/seed/reference.ts). OFFER = what a studio that signed up under the closed
// "free until 31 Dec 2026" offer keeps (Subscription.keptTerms); TRIAL = the Free plan everyone else gets now.
const plan = (limits: Record<string, unknown>, code = 'STARTER', extra: Record<string, unknown> = {}) => ({ code, limits, features: [], comingSoon: [], ...extra }) as unknown as PlanDto
const TRIAL = plan({ eventsPerMonth: null, eventsTotal: 1, photosPerEvent: 200, uploadGbPerMonth: null, uploadGbTotal: null, trialDays: 5, galleryDays: 7, favourites: false })
const OFFER = plan({ eventsPerMonth: null, eventsTotal: 5, photosPerEvent: 3500, uploadGbPerMonth: null, uploadGbTotal: 500, trialDays: 14, galleryDays: 7, favourites: false, launchOffer: true })
const PRO = plan({ eventsPerMonth: null, eventsTotal: null, photosPerEvent: null, uploadGbPerMonth: null, uploadGbTotal: null, addonEvents: null, addonEventsPricePaise: 49_900, favourites: false }, 'PRO')
const VIP = plan({ eventsPerMonth: null, eventsTotal: null, fairUseEventsPerMonth: 300, photosPerEvent: null, uploadGbPerMonth: null, uploadGbTotal: null, favourites: true }, 'ALL_ACCESS')
const ist = (s: string) => new Date(`${s}+05:30`)

describe('plan cards', () => {
  it('Free trial: 1 customer event and up to 200 photos per event, on any date (no calendar month in it)', () => {
    for (const day of ['2026-11-02T10:00:00', '2026-12-26T10:00:00', '2027-02-01T10:00:00']) {
      expect(planLimitLines(TRIAL, ist(day))).toEqual(['1 customer event', 'Up to 200 photos per event', 'Customer gallery open 7 days', 'No card needed', 'Customers pick with a heart'])
    }
  })

  it('a trial plan with more events says "in total", with no month', () => {
    expect(planLimitLines(plan({ ...(TRIAL.limits as object), eventsTotal: 3 }), ist('2026-12-26T10:00:00'))[0]).toBe('3 customer events in total')
  })

  it('Offer studio in November: 5 events in November + 5 in December, 500 GB each month', () => {
    expect(planLimitLines(OFFER, ist('2026-11-02T10:00:00'))).toEqual([
      '5 customer events in November + 5 in December',
      'Up to 3,500 photos per event',
      '500 GB of uploads each month',
      'Customer gallery open 7 days',
      'No card needed',
      'Customers pick with a heart',
    ])
  })

  it('Offer studio in December: December only', () => {
    const lines = planLimitLines(OFFER, ist('2026-12-05T10:00:00'))
    expect(lines[0]).toBe('5 customer events in December')
    expect(lines[2]).toBe('500 GB of uploads in December')
  })

  it('Offer studio after the offer: one allowance', () => {
    const lines = planLimitLines(OFFER, ist('2027-02-01T10:00:00'))
    expect(lines[0]).toBe('5 customer events in total')
    expect(lines[2]).toBe('500 GB of uploads')
  })

  it('Pro: unlimited events and photos, no monthly upload line, no Face Recognition', () => {
    expect(planLimitLines(PRO)).toEqual(['Unlimited customer events', 'Unlimited photos per event', 'Customers pick with a heart'])
  })

  it('VIP: unlimited events (fair use) and photos, no monthly upload line', () => {
    expect(planLimitLines(VIP)).toEqual(['Unlimited customer events (fair use)', 'Unlimited photos per event', 'Customer favourites (tick + heart)'])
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

describe("pricing card lines: the limit lines, then the plan's other features", () => {
  const VIP_FEATURES = ['Unlimited customer events', 'Unlimited photos per event', 'Customer favourites', 'Priority support', 'QR & Setup', 'Face Recognition']
  const vip = (features: string[], comingSoon: string[] = []) => plan(VIP.limits as Record<string, unknown>, 'ALL_ACCESS', { features, comingSoon })

  it('VIP: the lines that only restate a limit are not repeated; the rest follow in the admin order', () => {
    expect(planCardLines(vip(VIP_FEATURES))).toEqual(['Unlimited customer events (fair use)', 'Unlimited photos per event', 'Customer favourites (tick + heart)', 'Priority support', 'QR & Setup', 'Face Recognition'])
  })

  it('a line the admin adds shows; one the admin removes is gone', () => {
    expect(planCardLines(vip(['Free onboarding call', 'QR & Setup']))).toEqual(['Unlimited customer events (fair use)', 'Unlimited photos per event', 'Customer favourites (tick + heart)', 'Free onboarding call', 'QR & Setup'])
  })

  it('"coming soon" lines say so', () => {
    expect(planCardLines(vip(['Face Recognition'], ['Face Recognition'])).at(-1)).toBe('Face Recognition (coming soon)')
  })

  it('a line is listed once, however it is cased', () => {
    expect(planCardLines(vip(['qr & setup', 'QR & Setup'])).filter((l) => /qr/i.test(l))).toEqual(['qr & setup'])
  })

  it('a line about something else that happens to mention events or photos still shows', () => {
    const lines = planCardLines(vip(['Free workshop for your team', 'Photos on your own website']))
    expect(lines).toEqual(expect.arrayContaining(['Free workshop for your team', 'Photos on your own website']))
  })

  it('Free: every feature line restates a limit, so nothing is added', () => {
    const free = plan(TRIAL.limits as Record<string, unknown>, 'STARTER', {
      features: ['5 customer events in November + 5 in December', 'Up to 3,500 photos per event', '500 GB of uploads each month (all events)', 'Customer gallery open 7 days', 'No card needed', 'Customers pick with a heart'],
    })
    expect(planCardLines(free, ist('2026-11-02T10:00:00'))).toEqual(planLimitLines(free, ist('2026-11-02T10:00:00')))
  })

  it('a plan with no feature list still gets its limit lines', () => {
    expect(planCardLines({ code: 'PRO', limits: PRO.limits } as unknown as PlanDto)).toEqual(planLimitLines(PRO))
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

  it('Free trial (5 days): "Events 0/1", no month, and the day the trial ends', () => {
    const free = meter({ period: null, events: { used: 0, limit: 1, addon: 0 }, uploads: { usedBytes: 0, limitBytes: null }, photosPerEvent: 200, resetsOn: '2026-12-31T04:30:00.000Z' })
    expect(meterText(free)).toBe('Events 0/1 · Uploads 0 GB · trial ends 31 Dec')
    expect(limitNote({ ...free, events: { used: 1, limit: 1, addon: 0 } }, 'events')).toBe("You've used your 1 trial event. Upgrade to Pro to keep creating events.")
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
