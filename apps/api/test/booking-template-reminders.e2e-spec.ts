import './dt-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { toIstParts } from '@weddyzone/shared'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { BOOKING_BACKFILL_KEY, backfillBookingReminders, undoBookingReminderBackfill } from '../src/default-templates/backfill-booking-reminders'
import { DefaultTemplatesJobsService } from '../src/default-templates/default-templates-jobs.service'
import { ReminderSenderService } from '../src/reminders/reminder-sender.service'
import { restoreDtFlag } from './dt-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Update A: every Active Customer template (Auto and Manual) makes a reminder on each booking, each at its own
// timing against the booking's real dates; a time that has already passed is kept as Overdue (never sent on its
// own); a one-time backfill gives existing bookings the ones they miss; switching a template on or off only
// affects new bookings.

const DAY = 86_400_000

interface Dto {
  id: string
  status: string
  auto: boolean
  mode: 'AUTOMATIC' | 'MANUAL' | null
  sendAt: string
  message: string
}

describe('Every Active template makes a reminder on each booking', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jobs: DefaultTemplatesJobsService
  let sender: ReminderSenderService
  let A: SignedUp
  let admin: ReturnType<typeof request.agent>

  const booking = async (eventDays: number, name = 'Priya Raman') => {
    const b = (await A.agent.post('/api/v1/bookings').send({ customerName: name, phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(eventDays), orderPrice: 120000, advance: 20000 }).expect(201)).body
    await A.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(200)
    return b as { id: string }
  }
  const rows = (bookingId: string) => prisma.reminder.findMany({ where: { bookingId, type: 'CUSTOMER' }, include: { defaultTemplate: true }, orderBy: { sendAt: 'asc' } })
  const byName = async (bookingId: string) => new Map((await rows(bookingId)).map((r) => [r.defaultTemplate?.name ?? '(by hand)', r]))
  const at = (d: Date) => toIstParts(d)
  const dialog = async (bookingId: string) => (await A.agent.get(`/api/v1/bookings/${bookingId}/reminders`).expect(200)).body.reminders as Dto[]
  const tpl = async (name: string) => ((await A.agent.get('/api/v1/default-templates').expect(200)).body.templates as { id: string; name: string }[]).find((t) => t.name === name)!
  const patchBooking = (id: string, eventDays: number) =>
    A.agent.patch(`/api/v1/bookings/${id}`).send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(eventDays), orderPrice: 120000, advance: 20000 }).expect(200)

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    jobs = app.get(DefaultTemplatesJobsService)
    sender = app.get(ReminderSenderService)
    A = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
    const created = await createAdmin(prisma, { email: 'ops-update-a@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
    await A.agent.get('/api/v1/default-templates').expect(200) // the platform's first use: the defaults are seeded, "new bookings" start now
  })
  afterAll(async () => {
    restoreDtFlag()
    await app?.close()
  })

  describe('a new booking', () => {
    let id = ''

    it('gets one reminder for every Active Customer template (6 here), each at its own timing', async () => {
      id = (await booking(30)).id
      const m = await byName(id)
      expect([...m.keys()].sort()).toEqual(['Booking confirmed', 'Event reminder', 'Event tomorrow', 'Final payment', 'Payment due', 'Thank you'])
      expect(at(m.get('Payment due')!.sendAt)).toEqual({ date: isoDaysFromToday(23), time: '10:00' }) // 7 days before
      expect(at(m.get('Event reminder')!.sendAt)).toEqual({ date: isoDaysFromToday(28), time: '10:00' }) // 2 days before
      expect(at(m.get('Event tomorrow')!.sendAt)).toEqual({ date: isoDaysFromToday(29), time: '18:00' }) // 1 day before
      expect(at(m.get('Thank you')!.sendAt)).toEqual({ date: isoDaysFromToday(31), time: '11:00' }) // 1 day after
      expect(at(m.get('Final payment')!.sendAt)).toEqual({ date: isoDaysFromToday(33), time: '10:00' }) // 3 days after
      // "On booking day": today at 10:00, or the next slot (never Overdue for a booking made now).
      expect(m.get('Booking confirmed')!.status).toBe('SCHEDULED')
      expect([...m.values()].every((r) => r.status === 'SCHEDULED' && r.phone === '+919840011111')).toBe(true)
    })

    it('Auto templates are Automatic, Manual ones are Manual (their own source, no bell)', async () => {
      const m = await byName(id)
      for (const name of ['Booking confirmed', 'Event reminder', 'Thank you']) expect(m.get(name)).toMatchObject({ source: 'auto', auto: true })
      for (const name of ['Payment due', 'Event tomorrow', 'Final payment']) expect(m.get(name)).toMatchObject({ source: 'template', auto: false })
      const list = await dialog(id)
      expect(list).toHaveLength(6)
      expect(list.filter((r) => r.mode === 'AUTOMATIC')).toHaveLength(3)
      expect(list.filter((r) => r.mode === 'MANUAL')).toHaveLength(3)
    })

    it('at their time both go to "Ready to send" (a tap on Send); only the Automatic ones ring the bell', async () => {
      await sender.run(new Date(Date.now() + 60 * DAY))
      const m = await byName(id)
      expect([...m.values()].every((r) => r.status === 'READY')).toBe(true)
      await jobs.run()
      const after = await byName(id)
      for (const name of ['Booking confirmed', 'Event reminder', 'Thank you']) expect(after.get(name)!.readyNotifiedAt).not.toBeNull()
      for (const name of ['Payment due', 'Event tomorrow', 'Final payment']) expect(after.get(name)!.readyNotifiedAt).toBeNull()
      // The studio taps Send on a Manual one: it goes like any ready reminder.
      const pay = (await dialog(id)).find((r) => r.mode === 'MANUAL')!
      const sent = (await A.agent.post(`/api/v1/reminders/${pay.id}/send`).expect(201)).body
      expect(sent.reminder).toMatchObject({ status: 'SENT', mode: 'MANUAL' })
    })

    it('never twice: syncing again and the job add nothing', async () => {
      await A.agent.post(`/api/v1/default-templates/bookings/${id}/sync`).expect(200)
      await jobs.run()
      expect(await rows(id)).toHaveLength(6)
    })

    it('a booking saved without the page’s call gets them from the job; a deleted booking gets none', async () => {
      const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Kavya', phone: '98400 22222', eventName: 'Reception', eventDate: isoDaysFromToday(40), orderPrice: 50000, advance: 0 }).expect(201)).body
      const gone = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Gone', phone: '98400 33333', eventName: 'Reception', eventDate: isoDaysFromToday(40), orderPrice: 50000, advance: 0 }).expect(201)).body
      await A.agent.delete(`/api/v1/bookings/${gone.id}`).expect(204)
      await jobs.run()
      expect(await rows(b.id)).toHaveLength(6)
      expect(await rows(gone.id)).toHaveLength(0)
    })
  })

  describe('a time that has already passed', () => {
    let id = ''

    it('is kept as Overdue at its true time, not sent and not moved to "now"', async () => {
      id = (await booking(0)).id // the event is today
      const m = await byName(id)
      for (const name of ['Payment due', 'Event reminder', 'Event tomorrow']) expect(m.get(name)!.status).toBe('OVERDUE')
      for (const name of ['Booking confirmed', 'Final payment', 'Thank you']) expect(m.get(name)!.status).toBe('SCHEDULED')
      expect(at(m.get('Payment due')!.sendAt)).toEqual({ date: isoDaysFromToday(-7), time: '10:00' })
      expect(at(m.get('Event reminder')!.sendAt)).toEqual({ date: isoDaysFromToday(-2), time: '10:00' })
      // Auto and Manual both: Overdue keeps its label.
      expect(m.get('Event reminder')).toMatchObject({ source: 'auto' })
      expect(m.get('Payment due')).toMatchObject({ source: 'template' })
      // The scheduler never picks an Overdue one.
      await sender.run(new Date(Date.now() + 90 * DAY))
      const after = await byName(id)
      for (const name of ['Payment due', 'Event reminder', 'Event tomorrow']) expect(after.get(name)!.status).toBe('OVERDUE')
      for (const name of ['Booking confirmed', 'Final payment', 'Thank you']) expect(after.get(name)!.status).toBe('READY')
      expect((await dialog(id)).filter((r) => r.status === 'OVERDUE')).toHaveLength(3)
    })

    it('the studio can send it, give it a new time, or delete it', async () => {
      const m = await byName(id)
      const sendId = m.get('Payment due')!.id
      const sent = (await A.agent.post(`/api/v1/reminders/${sendId}/send`).expect(201)).body
      expect(sent.reminder.status).toBe('SENT')

      const editId = m.get('Event reminder')!.id
      await A.agent.patch(`/api/v1/reminders/${editId}`).send({ body: 'Hi {name}, see you soon! – {studio}', date: isoDaysFromToday(3), time: '09:00' }).expect(200)
      expect(await prisma.reminder.findUniqueOrThrow({ where: { id: editId } })).toMatchObject({ status: 'SCHEDULED', error: null })

      const delId = m.get('Event tomorrow')!.id
      await A.agent.delete(`/api/v1/reminders/${delId}`).expect(204)
      expect(await prisma.reminder.findUniqueOrThrow({ where: { id: delId } })).toMatchObject({ status: 'CANCELLED', error: 'Deleted' })
      // Deleted by the studio: never made again.
      await A.agent.post(`/api/v1/default-templates/bookings/${id}/sync`).expect(200)
      expect(await rows(id)).toHaveLength(6)
    })

    it('a changed event date moves them all, Manual ones too; an Overdue one whose new time is ahead is Scheduled again', async () => {
      const b = await booking(0)
      const before = await byName(b.id)
      expect(before.get('Final payment')).toMatchObject({ status: 'SCHEDULED' })
      await patchBooking(b.id, 30)
      expect((await jobs.run()).moved).toBeGreaterThanOrEqual(1)
      const after = await byName(b.id)
      expect(after.get('Final payment')!.sendAt.getTime() - before.get('Final payment')!.sendAt.getTime()).toBe(30 * DAY)
      expect(after.get('Booking confirmed')!.sendAt.getTime()).toBe(before.get('Booking confirmed')!.sendAt.getTime())
      for (const name of ['Payment due', 'Event reminder', 'Event tomorrow']) expect(after.get(name)).toMatchObject({ status: 'SCHEDULED', error: null })
      expect(at(after.get('Payment due')!.sendAt)).toEqual({ date: isoDaysFromToday(23), time: '10:00' })
      // And back so close that they are past again: Scheduled ones are cancelled (as before), not sent late.
      await patchBooking(b.id, 3)
      await jobs.run()
      expect((await byName(b.id)).get('Payment due')).toMatchObject({ status: 'CANCELLED', error: 'The new event date put its time in the past' })
    })

    it('a deleted booking cancels its Overdue ones too', async () => {
      const b = await booking(0)
      await A.agent.delete(`/api/v1/bookings/${b.id}`).expect(204)
      expect((await rows(b.id)).filter((r) => r.status === 'OVERDUE' || r.status === 'SCHEDULED')).toHaveLength(0)
    })
  })

  describe('auto-sending is Off for the platform', () => {
    it('Manual templates still make their reminders; Auto ones are not made (as before)', async () => {
      await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(200)
      try {
        const b = await booking(30)
        await jobs.run()
        const m = await byName(b.id)
        expect([...m.keys()].sort()).toEqual(['Event tomorrow', 'Final payment', 'Payment due'])
        expect([...m.values()].every((r) => r.source === 'template')).toBe(true)
      } finally {
        await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: true }).expect(200)
      }
    })
  })

  describe('switching a template on or off', () => {
    it('only new bookings change: an existing booking keeps every reminder and gains none', async () => {
      const existing = await booking(30)
      const before = (await rows(existing.id)).map((r) => r.id).sort()
      const pay = await tpl('Payment due')
      const thanks = await tpl('Thank you')

      // Off for this studio: nothing is removed, a new booking does not get it.
      await A.agent.put(`/api/v1/default-templates/${pay.id}/override`).send({ active: false }).expect(200)
      await A.agent.post(`/api/v1/default-templates/bookings/${existing.id}/sync`).expect(200)
      await jobs.run()
      expect((await rows(existing.id)).map((r) => r.id).sort()).toEqual(before)
      const without = await booking(30)
      expect((await byName(without.id)).has('Payment due')).toBe(false)
      expect(await rows(without.id)).toHaveLength(5)

      // Off by the admin for everyone: still nothing removed from existing bookings.
      const thanksForm = await adminForm(thanks.id)
      await admin.put(`/api/v1/admin/default-templates/${thanks.id}`).send({ ...thanksForm, active: false }).expect(200)
      await jobs.run()
      expect((await rows(existing.id)).map((r) => r.id).sort()).toEqual(before)
      expect((await byName((await booking(30)).id)).has('Thank you')).toBe(false)

      // Back on (studio and admin): an existing booking still gains nothing; new bookings get both.
      await A.agent.delete(`/api/v1/default-templates/${pay.id}/override`).expect(200)
      await admin.put(`/api/v1/admin/default-templates/${thanks.id}`).send({ ...thanksForm, active: true }).expect(200)
      await A.agent.post(`/api/v1/default-templates/bookings/${existing.id}/sync`).expect(200)
      await jobs.run()
      expect((await rows(existing.id)).map((r) => r.id).sort()).toEqual(before)
      const fresh = await byName((await booking(30)).id)
      expect(fresh.has('Payment due') && fresh.has('Thank you')).toBe(true)
    })

    it('a changed event date moves the reminders it has but never adds one for a template switched on later (Auto too)', async () => {
      const thanks = await tpl('Thank you') // an Auto template
      await A.agent.put(`/api/v1/default-templates/${thanks.id}/override`).send({ active: false }).expect(200)
      const b = await booking(30)
      const before = await byName(b.id)
      expect(before.has('Thank you')).toBe(false)
      expect(before.size).toBe(5)
      await A.agent.delete(`/api/v1/default-templates/${thanks.id}/override`).expect(200) // switched on again afterwards

      await patchBooking(b.id, 45)
      await A.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(200)
      await jobs.run()
      const after = await byName(b.id)
      expect(after.has('Thank you')).toBe(false)
      expect(after.size).toBe(5)
      expect(after.get('Payment due')!.sendAt.getTime() - before.get('Payment due')!.sendAt.getTime()).toBe(15 * DAY) // what it has still moves
    })

    const adminForm = async (id: string) => {
      const t = ((await admin.get('/api/v1/admin/default-templates').expect(200)).body.templates as Record<string, unknown>[]).find((x) => x.id === id)!
      return { name: t.name, type: t.type, message: t.message, timingType: t.timingType, days: t.days, defaultTime: t.defaultTime, sendingMode: t.sendingMode, active: t.active }
    }
  })

  describe('one-time backfill for existing bookings', () => {
    /** A booking made before this update: only "Booking confirmed" was ever created for it. */
    const oldBooking = async (eventDays: number, name: string) => {
      const b = await booking(eventDays, name)
      const confirmed = (await byName(b.id)).get('Booking confirmed')!
      await prisma.reminder.deleteMany({ where: { bookingId: b.id, id: { not: confirmed.id } } })
      await prisma.reminder.update({ where: { id: confirmed.id }, data: { status: 'SENT', sentAt: new Date() } })
      await prisma.booking.update({ where: { id: b.id }, data: { createdAt: new Date(Date.now() - 400 * DAY), bookingDate: new Date(`${isoDaysFromToday(-400)}T00:00:00Z`) } })
      return { id: b.id, confirmedId: confirmed.id }
    }

    it('adds the missing reminders without duplicating "Booking confirmed"; passed ones are Overdue', async () => {
      const past = await oldBooking(-300, 'Akilesh') // event long ago
      const future = await oldBooking(20, 'Meena') // event ahead
      // One the studio picked by hand from its own "Payment due" copy: not made a second time.
      await A.agent.get('/api/v1/reminder-templates').expect(200) // the studio's own copies of the defaults are made on first use
      const own = await prisma.reminderTemplate.findFirstOrThrow({ where: { studioId: A.studioId, defaultKey: 'PAYMENT_DUE' } })
      await prisma.reminder.create({ data: { studioId: A.studioId, type: 'CUSTOMER', refId: future.id, bookingId: future.id, templateId: own.id, body: 'Payment due', toName: 'Meena', phone: '+919840011111', status: 'SENT', sendAt: new Date(), nextAttemptAt: new Date() } })

      const done = (await backfillBookingReminders(prisma))!
      expect(done).not.toBeNull()
      expect(await prisma.platformSetting.findUnique({ where: { key: BOOKING_BACKFILL_KEY } })).not.toBeNull()

      // The long-ago event: the other 5 are added, all Overdue (their times are in the past), 6 in all.
      const p = await byName(past.id)
      expect(p.size).toBe(6)
      expect(p.get('Booking confirmed')!.id).toBe(past.confirmedId)
      for (const name of ['Payment due', 'Event reminder', 'Event tomorrow', 'Final payment', 'Thank you']) expect(p.get(name)!.status).toBe('OVERDUE')
      expect(at(p.get('Payment due')!.sendAt).date).toBe(isoDaysFromToday(-307))
      expect(done.perBooking.find((b) => b.bookingId === past.id)).toMatchObject({ customerName: 'Akilesh', added: 5, overdue: 5, total: 6 })

      // The upcoming event: future ones are Scheduled, passed ones Overdue; "Payment due" was picked by hand, so not added.
      const f = await byName(future.id)
      expect(f.get('Event reminder')).toMatchObject({ status: 'SCHEDULED', source: 'auto' })
      expect(f.get('Thank you')).toMatchObject({ status: 'SCHEDULED' })
      expect(f.get('Final payment')).toMatchObject({ status: 'SCHEDULED', source: 'template' })
      expect([...f.values()].filter((r) => r.defaultTemplate?.name === 'Payment due')).toHaveLength(0)
      expect(done.perBooking.find((b) => b.bookingId === future.id)).toMatchObject({ customerName: 'Meena', added: 4 })

      // Nothing the studio already had was touched.
      expect((await prisma.reminder.findUniqueOrThrow({ where: { id: past.confirmedId } })).status).toBe('SENT')
      // The scheduler leaves the Overdue ones alone.
      await sender.run(new Date(Date.now() + 90 * DAY))
      expect((await byName(past.id)).get('Payment due')!.status).toBe('OVERDUE')
    })

    it('runs once; running the same work again adds nothing', async () => {
      expect(await backfillBookingReminders(prisma)).toBeNull()
      await prisma.platformSetting.delete({ where: { key: BOOKING_BACKFILL_KEY } })
      const again = (await backfillBookingReminders(prisma))!
      expect(again.created).toBe(0)
    })

    it('can be undone: its unsent reminders are removed, everything else stays', async () => {
      const b = await oldBooking(-200, 'Undo')
      await prisma.platformSetting.delete({ where: { key: BOOKING_BACKFILL_KEY } })
      const done = (await backfillBookingReminders(prisma))!
      expect(done.perBooking.find((x) => x.bookingId === b.id)?.added).toBe(5)
      const removed = await undoBookingReminderBackfill(prisma)
      expect(removed).toBeGreaterThanOrEqual(5)
      expect(await rows(b.id)).toHaveLength(1)
      expect(await prisma.platformSetting.findUnique({ where: { key: BOOKING_BACKFILL_KEY } })).toBeNull()
    })
  })
})
