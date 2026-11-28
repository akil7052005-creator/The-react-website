// 12-hour times (3:30 PM) on screen, 24-hour "HH:MM" (15:30) everywhere else: the API, the database
// and the scheduler keep the 24-hour value. All times are India time (Asia/Kolkata, UTC+5:30).

export type Period = 'AM' | 'PM'

export interface Time12h {
  /** 1 to 12 */
  hour: number
  /** 0 to 59 */
  minute: number
  period: Period
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
const pad = (n: number) => String(n).padStart(2, '0')

/** "HH:MM" (24-hour) is valid. */
export const isTime24h = (v: string | null | undefined): v is string => typeof v === 'string' && HHMM.test(v)

/**
 * 12-hour parts → "HH:MM": 12:xx AM → 00:xx, 1–11 AM → 01–11, 12:xx PM → 12:xx, 1–11 PM → 13–23.
 * Throws on parts outside 1–12 / 0–59.
 */
export function to24h({ hour, minute, period }: Time12h): string {
  if (!Number.isInteger(hour) || hour < 1 || hour > 12) throw new RangeError(`Hour must be 1 to 12, got ${hour}`)
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw new RangeError(`Minute must be 0 to 59, got ${minute}`)
  const h = period === 'AM' ? (hour === 12 ? 0 : hour) : hour === 12 ? 12 : hour + 12
  return `${pad(h)}:${pad(minute)}`
}

/** "HH:MM" → 12-hour parts (00:05 → 12:05 AM, 12:00 → 12:00 PM, 23:59 → 11:59 PM), or null if invalid. */
export function to12h(value: string | null | undefined): Time12h | null {
  if (!isTime24h(value)) return null
  const [h, minute] = value.split(':').map(Number)
  return { hour: h % 12 === 0 ? 12 : h % 12, minute, period: h < 12 ? 'AM' : 'PM' }
}

/** "15:30" → "3:30 PM", "00:05" → "12:05 AM" ('' for an invalid value). */
export function formatTime12h(value: string | null | undefined): string {
  const t = to12h(value)
  return t ? `${t.hour}:${pad(t.minute)} ${t.period}` : ''
}

const IST_OFFSET_MS = 5.5 * 3_600_000

/** A moment as India time "HH:MM" in 12-hour form: e.g. a reminder's sendAt → "3:30 PM". */
export function formatIstTime12h(moment: Date | string): string {
  const d = typeof moment === 'string' ? new Date(moment) : moment
  return formatTime12h(new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16))
}

/** The next full hour in India from `now` (2:31 PM → 3:00 PM; 2:00 PM → 3:00 PM), with its date. */
export function nextFullHourIST(now: Date = new Date()): { date: string; time: string } {
  const ist = now.getTime() + IST_OFFSET_MS
  const next = new Date(Math.floor(ist / 3_600_000) * 3_600_000 + 3_600_000).toISOString()
  return { date: next.slice(0, 10), time: next.slice(11, 16) }
}

/** The minute choices: 00, 05 … 55, plus `keep` when it isn't a multiple of 5 (an existing time). */
export function minuteOptions(keep?: number | null): number[] {
  const list = Array.from({ length: 12 }, (_, i) => i * 5)
  if (keep != null && Number.isInteger(keep) && keep >= 0 && keep <= 59 && keep % 5 !== 0) list.push(keep)
  return list.sort((a, b) => a - b)
}
