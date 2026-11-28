// Festival greetings: Wedmanage (the platform admin) wishes every studio on festivals. Each greeting is
// an in-app notification that appears in the studio's bell at the chosen date and time (India).

import { z } from 'zod'
import { dateSchema } from './validators'

export const FESTIVAL_TITLE_MAX = 80
export const FESTIVAL_MESSAGE_MAX = 300

/** Bootstrap Icons shown next to the greeting in the bell. */
export const FESTIVAL_ICONS = [
  { icon: 'stars', label: 'Stars' },
  { icon: 'brightness-high', label: 'Sun' },
  { icon: 'moon-stars', label: 'Moon' },
  { icon: 'gift', label: 'Gift' },
  { icon: 'balloon-heart', label: 'Balloon' },
  { icon: 'flower1', label: 'Flower' },
  { icon: 'tree', label: 'Tree' },
  { icon: 'heart', label: 'Heart' },
] as const
export type FestivalIcon = (typeof FESTIVAL_ICONS)[number]['icon']

/**
 * Quick starts on the form. Only festivals on a fixed date carry it (`month-day`); the others move
 * every year, so the admin picks their date.
 */
export const FESTIVAL_SUGGESTIONS: readonly { name: string; title: string; message: string; icon: FestivalIcon; fixed?: string }[] = [
  { name: 'Diwali', title: 'Happy Diwali!', message: 'Wishing you and your team a bright and prosperous Diwali. May this season bring you beautiful moments to capture!', icon: 'stars' },
  { name: 'Pongal', title: 'Happy Pongal!', message: 'Wishing you a joyful Pongal and a harvest of happy clients this year.', icon: 'brightness-high' },
  { name: 'New Year', title: 'Happy New Year!', message: 'Thank you for being with Wedmanage. Wishing you a wonderful year full of weddings and memories.', icon: 'balloon-heart', fixed: '01-01' },
  { name: 'Christmas', title: 'Merry Christmas!', message: 'Wishing you and your family a merry Christmas and a peaceful holiday season.', icon: 'tree', fixed: '12-25' },
  { name: 'Eid', title: 'Eid Mubarak!', message: 'Wishing you peace, joy and happiness this Eid.', icon: 'moon-stars' },
  { name: 'Holi', title: 'Happy Holi!', message: 'May your life be as colourful as your best photographs. Happy Holi!', icon: 'flower1' },
  { name: 'Onam', title: 'Happy Onam!', message: 'Wishing you a happy and prosperous Onam.', icon: 'flower1' },
  { name: 'Ganesh Chaturthi', title: 'Happy Ganesh Chaturthi!', message: 'May Lord Ganesha bless your studio with success and new beginnings.', icon: 'gift' },
]

export const FESTIVAL_GREETING_STATUSES = ['SCHEDULED', 'SENDING', 'SENT', 'CANCELLED'] as const
export type FestivalGreetingStatus = (typeof FESTIVAL_GREETING_STATUSES)[number]
export const FESTIVAL_GREETING_STATUS_LABELS: Record<FestivalGreetingStatus, string> = { SCHEDULED: 'Scheduled', SENDING: 'Sending', SENT: 'Sent', CANCELLED: 'Cancelled' }

export const festivalGreetingSchema = z
  .object({
    title: z.string({ error: 'Title is required' }).trim().min(1, 'Title is required').max(FESTIVAL_TITLE_MAX, `Title must be at most ${FESTIVAL_TITLE_MAX} characters`),
    message: z.string({ error: 'Message is required' }).trim().min(1, 'Message is required').max(FESTIVAL_MESSAGE_MAX, `Message must be at most ${FESTIVAL_MESSAGE_MAX} characters`),
    icon: z.enum(FESTIVAL_ICONS.map((i) => i.icon) as [FestivalIcon, ...FestivalIcon[]]).default('stars'),
    /** Send now instead of at a date and time. */
    sendNow: z.boolean().default(false),
    date: z.preprocess((v) => (v === '' || v === null ? undefined : v), dateSchema.optional()),
    /** 24-hour "HH:MM", India time. */
    time: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time').optional()),
  })
  .superRefine((g, ctx) => {
    if (g.sendNow) return
    if (!g.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'Choose a date, or Send now' })
    if (!g.time) ctx.addIssue({ code: 'custom', path: ['time'], message: 'Choose a time, or Send now' })
  })
export type FestivalGreetingInput = z.input<typeof festivalGreetingSchema>
export type FestivalGreetingOutput = z.output<typeof festivalGreetingSchema>

export interface FestivalGreetingDto {
  id: string
  title: string
  message: string
  icon: string
  sendAt: string
  status: FestivalGreetingStatus
  sentAt: string | null
  /** Studios it reached (set once sent). */
  recipientCount: number | null
  createdAt: string
}

export interface FestivalGreetingListDto {
  data: FestivalGreetingDto[]
  /** Studios it would reach now (not removed, festival greetings not turned off). */
  studioCount: number
}
