// How plans read on the pricing pages (in the app and on the public site): the limits as short
// lines, from the plan's own limits, then the other lines of the plan's feature list, so what an
// admin edits in Plans shows everywhere.

import { quotaOf, trialPeriodsAhead, type PlanDto } from '@weddyzone/shared'

const n = (v: number) => v.toLocaleString('en-IN')
const gb = (v: number) => (v >= 1024 ? `${v % 1024 === 0 ? v / 1024 : (v / 1024).toFixed(1)} TB` : `${n(v)} GB`)

/**
 * "10 new customer events a month", "Up to 200 photos per event", … The Free trial's events are for the
 * whole 5-day trial: "1 customer event". (A studio that signed up under the closed 31 Dec offer sees its
 * own terms, marked `launchOffer`: "5 customer events in December", counted per calendar month.)
 */
export function planLimitLines(plan: PlanDto, now = new Date()): string[] {
  const q = quotaOf(plan.limits)
  const ahead = q.launchOffer ? trialPeriodsAhead(now) : []
  const lines: string[] = []
  // "(fair use)" only when the plan really has a fair-use cap on events. An empty photos limit is
  // "Unlimited". A plan with no monthly upload limit shows no uploads line.
  const pro = plan.code === 'PRO'
  if (q.eventsTotal !== null) lines.push(ahead.length ? `${n(q.eventsTotal)} customer events in ${ahead.join(` + ${n(q.eventsTotal)} in `)}` : q.eventsTotal === 1 ? '1 customer event' : `${n(q.eventsTotal)} customer events in total`)
  else if (q.eventsPerMonth !== null) lines.push(`${n(q.eventsPerMonth)} new customer events a month`)
  else lines.push(q.fairUseEventsPerMonth === null ? 'Unlimited customer events' : 'Unlimited customer events (fair use)')
  if (q.photosPerEvent !== null) lines.push(`Up to ${n(q.photosPerEvent)} photos per event`)
  else lines.push('Unlimited photos per event')
  if (q.uploadGbTotal !== null) {
    const when = ahead.length > 1 ? ' each month' : ahead.length === 1 ? ` in ${ahead[0]}` : ''
    lines.push(`${gb(q.uploadGbTotal)} of uploads${when}`)
  } else if (q.uploadGbPerMonth !== null) {
    // Pro: the monthly uploads are shared by all of the month's events, not per event.
    lines.push(`${gb(q.uploadGbPerMonth)} of uploads a month${q.eventsPerMonth !== null || pro ? ' (all events)' : ''}`)
  }
  if (q.galleryDays !== null) lines.push(`Customer gallery open ${q.galleryDays} days`)
  if (q.trialDays !== null) lines.push('No card needed')
  if (q.addonEvents) lines.push(`+${q.addonEvents} events add-on any month`)
  // Every plan's customers pick with a heart (VIP no longer has a separate favourites control).
  lines.push('Customers pick with a heart')
  return lines
}

/**
 * A feature line that only says again what the limit lines already say (events, photos, uploads,
 * gallery days, the heart pick): the limits are the truth for those, so it isn't
 * listed a second time. The same idea as the admin Plans card.
 */
const RESTATES_A_LIMIT =
  /customer events?|new events?|unlimited events?|events? (a|per|\/) ?month|events add-on|photos? (per|a|each) (event|upload)|per upload|of uploads|uploads? (a|each|per) month|gallery (open|days)|no card needed|pick(s)? with a heart|customers? pick|favou?rites?/i

/**
 * What a pricing card lists: the limit lines, then every other line of the plan's feature list in the
 * admin's order ("QR & Setup", "Priority support", a line an admin adds), with "(coming soon)" where
 * the admin ticked it.
 */
export function planCardLines(plan: PlanDto, now = new Date()): string[] {
  const lines = planLimitLines(plan, now)
  const have = new Set(lines.map((l) => l.toLowerCase()))
  const soon = new Set(plan.comingSoon ?? [])
  for (const f of plan.features ?? []) {
    const line = f.trim()
    if (!line || RESTATES_A_LIMIT.test(line) || have.has(line.toLowerCase())) continue
    have.add(line.toLowerCase())
    lines.push(soon.has(f) ? `${line} (coming soon)` : line)
  }
  return lines
}

/** Is this the free trial plan (no price for any period)? */
export const isTrialPlan = (plan: PlanDto) => quotaOf(plan.limits).trialDays !== null && Object.values(plan.prices ?? {}).every((p) => !p)
