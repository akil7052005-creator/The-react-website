import { describe, expect, it } from 'vitest'
import { appReviewEligible, appReviewPromptDue, cleanReviewText, customerReviewSchema, reviewSettingsSchema } from './reviews'

const DAY = 86_400_000
const now = new Date('2026-12-01T10:00:00Z')
const fresh = { reviewed: false, neverShow: false, dismissCount: 0, lastDismissedAt: null as Date | null }

describe('studio review popup rules', () => {
  it('waits for 7 days of use or a sent selection', () => {
    expect(appReviewEligible(new Date(now.getTime() - 6 * DAY), false, now)).toBe(false)
    expect(appReviewEligible(new Date(now.getTime() - 7 * DAY), false, now)).toBe(true)
    expect(appReviewEligible(new Date(now.getTime() - 1 * DAY), true, now)).toBe(true)
    expect(appReviewPromptDue(fresh, false, now).show).toBe(false)
  })

  it('X: hidden for 3 days; Don’t show again only after 3 X clicks', () => {
    expect(appReviewPromptDue(fresh, true, now)).toEqual({ show: true, allowNever: false })
    const x1 = { ...fresh, dismissCount: 1, lastDismissedAt: new Date(now.getTime() - 2 * DAY) }
    expect(appReviewPromptDue(x1, true, now).show).toBe(false)
    expect(appReviewPromptDue({ ...x1, lastDismissedAt: new Date(now.getTime() - 3 * DAY) }, true, now)).toEqual({ show: true, allowNever: false })
    expect(appReviewPromptDue({ ...x1, dismissCount: 3, lastDismissedAt: new Date(now.getTime() - 4 * DAY) }, true, now)).toEqual({ show: true, allowNever: true })
  })

  it('never again after Don’t show again or a review', () => {
    expect(appReviewPromptDue({ ...fresh, neverShow: true }, true, now).show).toBe(false)
    expect(appReviewPromptDue({ ...fresh, reviewed: true }, true, now).show).toBe(false)
  })
})

describe('review input', () => {
  it('needs 1–5 stars; text up to 1000 characters, control characters removed', () => {
    expect(customerReviewSchema.safeParse({ rating: 0 }).success).toBe(false)
    expect(customerReviewSchema.safeParse({ rating: 6 }).success).toBe(false)
    expect(customerReviewSchema.safeParse({ rating: 4.5 }).success).toBe(false)
    expect(customerReviewSchema.parse({ rating: 5, text: '  Great\u0000 work\r\n ' })).toEqual({ rating: 5, text: 'Great work' })
    expect(customerReviewSchema.safeParse({ rating: 5, text: 'x'.repeat(1001) }).success).toBe(false)
    expect(cleanReviewText('<script>alert(1)</script>')).toBe('<script>alert(1)</script>') // kept as text, shown escaped
  })

  it('Google review link must be https', () => {
    expect(reviewSettingsSchema.safeParse({ googleReviewUrl: 'https://g.page/r/abc/review' }).success).toBe(true)
    expect(reviewSettingsSchema.safeParse({ googleReviewUrl: '' }).success).toBe(true)
    expect(reviewSettingsSchema.safeParse({ googleReviewUrl: 'http://g.page/r/abc' }).success).toBe(false)
    expect(reviewSettingsSchema.safeParse({ googleReviewUrl: 'javascript:alert(1)' }).success).toBe(false)
  })
})
