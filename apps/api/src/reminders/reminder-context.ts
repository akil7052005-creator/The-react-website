import { Injectable } from '@nestjs/common'
import type { Prisma, Reminder } from '@prisma/client'
import {
  bookingDue,
  formatReminderDate,
  formatReminderMoney,
  isSelectionLocked,
  renderReminder,
  selectPath,
  STAFF_ROLE_LABELS,
  usedPlaceholders,
  type MessageTemplateKey,
  type ReminderAudience,
  type ReminderValues,
} from '@weddyzone/shared'
import { AppError } from '../common/errors'
import { toIso } from '../common/util'
import { config } from '../config'
import { PrismaService } from '../prisma/prisma.service'
import { SelectionsService } from '../selections/selections.service'

/** Values typed on a reminder's form, kept in reminders.vars. */
export interface ReminderVars {
  /** Customer: the Due typed on the form (paise); absent = the booking's due when it is sent. */
  duePaise?: number
  venue?: string
  reportTime?: string
  /** Photo selection: "after" = an update for a customer who has submitted (editing progress), sent only while the selection is submitted. */
  phase?: 'after'
  /** A "Team assigned" message (Team template, type STAFF): filled in when the team was saved, sent as written. */
  team?: true
  /** Team: the person's role ("Captain" or their category). */
  role?: string
  captain?: boolean
}

/** Prisma filter: the "Team assigned" messages (reminders made from a Team template when a team is saved). */
export const teamReminderWhere = (): Prisma.ReminderWhereInput => ({ type: 'STAFF', vars: { path: ['team'], equals: true } })

export const readVars = (v: unknown): ReminderVars => (v && typeof v === 'object' ? (v as ReminderVars) : {})

export const MESSAGE_KEY: Record<ReminderAudience, MessageTemplateKey> = {
  CUSTOMER: 'CUSTOMER_REMINDER',
  STAFF: 'STAFF_REMINDER',
  PHOTO_SELECTION: 'SELECTION_REMINDER',
}

type ReminderRef = Pick<Reminder, 'studioId' | 'type' | 'bookingId' | 'staffId' | 'selectionId' | 'eventBookingId' | 'body' | 'vars'>

export interface ReminderContext {
  values: ReminderValues
  toName: string
  /** The recipient's number on record ('' when there is none). */
  phone: string
  /** Set when the reminder must not be sent any more (deleted, paid, photos already selected). */
  cancel: string | null
  /** Customer reminders: the Due the message mentions. */
  duePaise: number | null
  event: { bookingId: string; name: string; date: string } | null
  /** A "Team assigned" message: its text is final (nothing to fill in). */
  asWritten?: boolean
}

/**
 * Builds a reminder's placeholder values from the live records (so {due} is the due at send time) and
 * says whether it should still be sent. Everything is read inside the reminder's own studio.
 */
@Injectable()
export class ReminderContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly selections: SelectionsService,
  ) {}

  async studioName(studioId: string) {
    return (await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { name: true } })).name
  }

  async load(r: ReminderRef, studioName?: string): Promise<ReminderContext> {
    const studio = studioName ?? (await this.studioName(r.studioId))
    const vars = readVars(r.vars)
    if (r.type === 'CUSTOMER') {
      const b = r.bookingId ? await this.prisma.booking.findFirst({ where: { id: r.bookingId, studioId: r.studioId } }) : null
      if (!b) return { values: { studio }, toName: '', phone: '', cancel: 'Booking was deleted', duePaise: null, event: null }
      const liveDue = bookingDue(b.orderPricePaise, b.paidPaise)
      const duePaise = vars.duePaise ?? liveDue
      const usesDue = usedPlaceholders(r.body, 'CUSTOMER').includes('due')
      const cancel = b.deletedAt ? 'Booking was deleted' : usesDue && liveDue === 0 ? 'Booking is fully paid' : null
      return {
        values: {
          name: b.customerName,
          event: b.eventName,
          event_date: formatReminderDate(toIso(b.eventDate)),
          // Optional: empty shows nothing (renderReminder tidies around it).
          end_date: b.endDate ? formatReminderDate(toIso(b.endDate)) : '',
          location: b.location ?? '',
          due: formatReminderMoney(duePaise),
          order_price: formatReminderMoney(b.orderPricePaise),
          studio,
        },
        toName: b.customerName,
        phone: b.phone,
        cancel,
        duePaise,
        event: { bookingId: b.id, name: b.eventName, date: toIso(b.eventDate) },
      }
    }
    if (r.type === 'STAFF' && vars.team) {
      // "Team assigned" (Team template): to a team member who may not be on the Staff list; the text was filled in when the team was saved.
      const b = r.eventBookingId ? await this.prisma.booking.findFirst({ where: { id: r.eventBookingId, studioId: r.studioId } }) : null
      return {
        values: { studio },
        toName: '',
        phone: '',
        cancel: !b || b.deletedAt ? 'Booking was deleted' : null,
        duePaise: null,
        event: b ? { bookingId: b.id, name: b.eventName, date: toIso(b.eventDate) } : null,
        asWritten: true,
      }
    }
    if (r.type === 'STAFF') {
      const s = r.staffId ? await this.prisma.staff.findFirst({ where: { id: r.staffId, studioId: r.studioId } }) : null
      if (!s) return { values: { studio }, toName: '', phone: '', cancel: 'Staff member was deleted', duePaise: null, event: null }
      const b = r.eventBookingId ? await this.prisma.booking.findFirst({ where: { id: r.eventBookingId, studioId: r.studioId } }) : null
      const cancel = s.deletedAt ? 'Staff member was deleted' : r.eventBookingId && (!b || b.deletedAt) ? 'The event’s booking was deleted' : null
      return {
        values: {
          staff_name: s.name,
          role: STAFF_ROLE_LABELS[s.role],
          event: b?.eventName ?? '',
          event_date: b ? formatReminderDate(toIso(b.eventDate)) : '',
          end_date: b?.endDate ? formatReminderDate(toIso(b.endDate)) : '',
          location: b?.location ?? '',
          venue: vars.venue ?? '',
          report_time: vars.reportTime ?? '',
          studio,
        },
        toName: s.name,
        phone: s.phone,
        cancel,
        duePaise: null,
        event: b ? { bookingId: b.id, name: b.eventName, date: toIso(b.eventDate) } : null,
      }
    }
    // Photo Selection: the project's customer, event, gallery link and code.
    try {
      const sel = await this.selections.dto(r.studioId, r.selectionId ?? '')
      return {
        values: {
          name: sel.client.name,
          event: sel.event.title,
          gallery_link: `${config().APP_URL}${selectPath(sel.publicToken)}`,
          code: sel.code,
          photo_count: String(sel.photoCount),
          gallery_expiry: formatReminderDate(sel.deadline),
          studio,
        },
        toName: sel.client.name,
        phone: sel.client.phone ?? '',
        cancel: vars.phase === 'after' ? (isSelectionLocked(sel.status) ? null : 'The selection was reopened') : isSelectionLocked(sel.status) ? 'Photos already selected' : null,
        duePaise: null,
        event: null,
      }
    } catch (e) {
      if (e instanceof AppError) return { values: { studio }, toName: '', phone: '', cancel: 'Project was deleted', duePaise: null, event: null }
      throw e
    }
  }

  render(body: string, type: ReminderAudience, ctx: ReminderContext) {
    if (ctx.asWritten) return { text: body, missing: [] as string[] }
    return renderReminder(body, type, ctx.values)
  }
}
