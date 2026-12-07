import './dt-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_REMINDER_TEMPLATES, toIstParts } from '@weddyzone/shared'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { DefaultTemplatesJobsService } from '../src/default-templates/default-templates-jobs.service'
import { ReminderSenderService } from '../src/reminders/reminder-sender.service'
import { restoreDtFlag } from './dt-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Default reminder templates with DEFAULT_TEMPLATES_ENABLED on (default-templates-off.e2e-spec.ts checks it off).

const DAY = 86_400_000

interface StudioTpl {
  id: string
  type: string
  name: string
  message: string
  timingType: string
  days: number
  defaultTime: string
  sendingMode: string
  active: boolean
  edited: boolean
}

describe('Default reminder templates', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let jobs: DefaultTemplatesJobsService
  let sender: ReminderSenderService
  let A: SignedUp
  let B: SignedUp
  let admin: ReturnType<typeof request.agent>

  const adminList = async () => (await admin.get('/api/v1/admin/default-templates').expect(200)).body as { autoSendingOn: boolean; templates: (StudioTpl & { id: string })[] }
  const adminTpl = async (name: string) => (await adminList()).templates.find((t) => t.name === name)!
  const studioList = async (s: SignedUp = A) => (await s.agent.get('/api/v1/default-templates').expect(200)).body as { autoSendingOn: boolean; templates: StudioTpl[]; linkedTemplateIds: string[] }
  const studioTpl = async (name: string, s: SignedUp = A) => (await studioList(s)).templates.find((t) => t.name === name)
  const booking = async (eventDays: number, s: SignedUp = A, extra: Record<string, unknown> = {}) => {
    const b = (await s.agent.post('/api/v1/bookings').send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(eventDays), orderPrice: 120000, advance: 20000, ...extra }).expect(201)).body
    await s.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(200)
    return b as { id: string; eventDate: string }
  }
  const autoOf = (bookingId: string) => prisma.reminder.findMany({ where: { bookingId, source: 'auto' }, include: { defaultTemplate: true }, orderBy: { sendAt: 'asc' } })
  const names = async (bookingId: string) => (await autoOf(bookingId)).map((r) => r.defaultTemplate?.name).sort()
  const form = (over: Record<string, unknown> = {}) => ({ name: 'Album ready', type: 'CUSTOMER', message: 'Hi {name}, your album is ready! – {studio}', timingType: 'AFTER_EVENT', days: 30, defaultTime: '11:00', sendingMode: 'MANUAL', active: true, ...over })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    jobs = app.get(DefaultTemplatesJobsService)
    sender = app.get(ReminderSenderService)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
    const created = await createAdmin(prisma, { email: 'ops-templates@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
  })
  afterAll(async () => {
    restoreDtFlag()
    await app?.close()
  })

  it('is on in /auth/me; the defaults are seeded once; auto-sending starts On', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.defaultTemplates).toBe(true)
    const l = await adminList()
    expect(l.autoSendingOn).toBe(true)
    expect(l.templates.map((t) => `${t.type}:${t.name}:${t.sendingMode}`)).toEqual([
      'CUSTOMER:Booking confirmed:AUTO',
      'CUSTOMER:Payment due:MANUAL',
      'CUSTOMER:Event reminder:AUTO',
      'CUSTOMER:Event tomorrow:MANUAL',
      'CUSTOMER:Final payment:MANUAL',
      'CUSTOMER:Thank you:AUTO',
      'STAFF:Duty reminder:MANUAL',
      'PHOTO_SELECTION:Selection pending:MANUAL',
    ])
    expect((await adminList()).templates).toHaveLength(8)
  })

  describe('admin', () => {
    it('is admin-only and validated; names are unique per type; Auto is for Customer templates', async () => {
      await A.agent.get('/api/v1/admin/default-templates').expect(403)
      await admin.post('/api/v1/admin/default-templates').send(form({ name: '' })).expect(400)
      await admin.post('/api/v1/admin/default-templates').send(form({ defaultTime: '10:07' })).expect(400)
      await admin.post('/api/v1/admin/default-templates').send(form({ days: 400 })).expect(400)
      await admin.post('/api/v1/admin/default-templates').send(form({ message: 'x'.repeat(1001) })).expect(400)
      const t = (await admin.post('/api/v1/admin/default-templates').send(form()).expect(201)).body
      await admin.post('/api/v1/admin/default-templates').send(form({ name: 'ALBUM  ready' })).expect(409)
      const staff = (await admin.post('/api/v1/admin/default-templates').send(form({ name: 'Album ready', type: 'STAFF', sendingMode: 'AUTO' })).expect(201)).body
      expect(staff.sendingMode).toBe('MANUAL')
      await admin.put(`/api/v1/admin/default-templates/${t.id}`).send(form({ type: 'STAFF' })).expect(400) // keeps its type
      const audit = await prisma.adminAuditLog.findFirst({ where: { action: 'default_template.create' } })
      expect(audit?.summary).toMatch(/Album ready/)
    })

    it('"On event day" can be saved and has no days', async () => {
      const t = (await admin.post('/api/v1/admin/default-templates').send(form({ name: 'Event morning', timingType: 'EVENT_DAY', days: 9, defaultTime: '07:00' })).expect(201)).body
      expect(t).toMatchObject({ timingType: 'EVENT_DAY', days: 0, defaultTime: '07:00' })
      expect(await studioTpl('Event morning', B)).toMatchObject({ timingType: 'EVENT_DAY', days: 0 })
    })

    it('editing the wording reaches studios without their own copy; studios with a copy keep theirs', async () => {
      const t = await adminTpl('Event tomorrow')
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ message: 'Hi {name}, see you tomorrow! – {studio}' }).expect(200)
      await admin.put(`/api/v1/admin/default-templates/${t.id}`).send({ ...form(), name: 'Event tomorrow', message: 'Hi {name}, all set for tomorrow! – {studio}', timingType: 'BEFORE_EVENT', days: 1, defaultTime: '18:00' }).expect(200)
      expect((await studioTpl('Event tomorrow', B))!.message).toBe('Hi {name}, all set for tomorrow! – {studio}')
      expect(await studioTpl('Event tomorrow', A)).toMatchObject({ message: 'Hi {name}, see you tomorrow! – {studio}', edited: true })
    })

    it('Off hides it from studios (an edited copy stays); delete keeps studios’ edited copies as their own template', async () => {
      const t = await adminTpl('Event tomorrow')
      await admin.put(`/api/v1/admin/default-templates/${t.id}`).send({ ...form(), name: 'Event tomorrow', timingType: 'BEFORE_EVENT', days: 1, defaultTime: '18:00', active: false }).expect(200)
      expect(await studioTpl('Event tomorrow', B)).toBeUndefined()
      expect((await studioTpl('Event tomorrow', A))!.active).toBe(true)

      const r = (await admin.delete(`/api/v1/admin/default-templates/${t.id}`).expect(200)).body
      expect(r.keptCopies).toBe(1)
      expect(await studioTpl('Event tomorrow', A)).toBeUndefined()
      const own = (await A.agent.get('/api/v1/reminder-templates').expect(200)).body as { name: string; body: string; isDefault: boolean }[]
      expect(own.find((x) => x.name === 'Event tomorrow')).toMatchObject({ body: 'Hi {name}, see you tomorrow! – {studio}', isDefault: false })
    })
  })

  describe('studio', () => {
    it('sees the defaults; an unedited seeded copy is linked, an edited one stays the studio’s own', async () => {
      const own = (await B.agent.get('/api/v1/reminder-templates').expect(200)).body as { id: string; name: string; body: string }[]
      const pay = own.find((x) => x.name === 'Payment due')!
      const event = own.find((x) => x.name === 'Event reminder')!
      await B.agent.patch(`/api/v1/reminder-templates/${event.id}`).send({ name: 'Event reminder', body: `${event.body} 🙏` }).expect(200)
      const l = await studioList(B)
      expect(l.linkedTemplateIds).toContain(pay.id)
      expect(l.linkedTemplateIds).not.toContain(event.id)
      expect(l.linkedTemplateIds).toHaveLength(DEFAULT_REMINDER_TEMPLATES.length - 1)
      // The studio's rows themselves are untouched.
      expect((await prisma.reminderTemplate.findUniqueOrThrow({ where: { id: pay.id } })).body).toBe(pay.body)
    })

    it('edit makes the studio’s copy; Auto/Manual and Off are its own; Reset goes back; no delete; scoped per studio', async () => {
      const t = (await studioTpl('Payment due'))!
      const e = (await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ message: 'Pay {due} please – {studio}', days: 5, defaultTime: '09:30' }).expect(200)).body
      expect(e).toMatchObject({ message: 'Pay {due} please – {studio}', days: 5, defaultTime: '09:30', edited: true })
      expect((await adminTpl('Payment due')).message).toBe(DEFAULT_REMINDER_TEMPLATES.find((d) => d.key === 'PAYMENT_DUE')!.body) // admin original unchanged
      expect((await studioTpl('Payment due', B))!.edited).toBe(false)

      expect((await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ sendingMode: 'AUTO' }).expect(200)).body.sendingMode).toBe('AUTO')
      expect((await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ active: false }).expect(200)).body.active).toBe(false)
      const reset = (await A.agent.delete(`/api/v1/default-templates/${t.id}/override`).expect(200)).body
      expect(reset).toMatchObject({ edited: false, active: true, sendingMode: 'MANUAL', days: 7, defaultTime: '10:00' })

      await A.agent.delete(`/api/v1/default-templates/${t.id}`).expect(404) // no delete for studios
      const duty = (await studioTpl('Duty reminder'))!
      await A.agent.put(`/api/v1/default-templates/${duty.id}/override`).send({ sendingMode: 'AUTO' }).expect(400)
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ defaultTime: '25:00' }).expect(400)
    })
  })

  describe('automatic reminders', () => {
    it('a new booking gets one reminder per Auto template, at the right times; never twice', async () => {
      const b = await booking(30)
      expect(await names(b.id)).toEqual(['Booking confirmed', 'Event reminder', 'Thank you'])
      const rows = await autoOf(b.id)
      const at = (name: string) => toIstParts(rows.find((r) => r.defaultTemplate?.name === name)!.sendAt)
      expect(at('Event reminder')).toEqual({ date: isoDaysFromToday(28), time: '10:00' })
      expect(at('Thank you')).toEqual({ date: isoDaysFromToday(31), time: '11:00' })
      expect(rows.every((r) => r.status === 'SCHEDULED' && r.auto && r.type === 'CUSTOMER' && r.phone === '+919840011111')).toBe(true)
      // The booking's list shows them (with the existing Automatic tag).
      const list = (await A.agent.get(`/api/v1/bookings/${b.id}/reminders`).expect(200)).body.reminders as { auto: boolean }[]
      expect(list.filter((r) => r.auto)).toHaveLength(3)

      await A.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(200)
      await jobs.run()
      expect(await autoOf(b.id)).toHaveLength(3)
      // Another studio's booking can't be synced from here.
      await B.agent.post(`/api/v1/default-templates/bookings/${b.id}/sync`).expect(404)
    })

    it('skips a time that has passed ("2 days before" for an event tomorrow); the studio’s Auto/Manual choice counts', async () => {
      expect(await names((await booking(1)).id)).toEqual(['Booking confirmed', 'Thank you'])
      const pay = (await studioTpl('Payment due'))!
      await A.agent.put(`/api/v1/default-templates/${pay.id}/override`).send({ sendingMode: 'AUTO' }).expect(200)
      const ev = (await studioTpl('Event reminder'))!
      await A.agent.put(`/api/v1/default-templates/${ev.id}/override`).send({ active: false }).expect(200)
      expect(await names((await booking(30)).id)).toEqual(['Booking confirmed', 'Payment due', 'Thank you'])
      await A.agent.delete(`/api/v1/default-templates/${ev.id}/override`).expect(200)
    })

    it('the job makes them for bookings saved without the page’s call; a booking the studio deleted gets none', async () => {
      const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Kavya', phone: '98400 22222', eventName: 'Reception', eventDate: isoDaysFromToday(40), orderPrice: 50000, advance: 0 }).expect(201)).body
      const gone = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Gone', phone: '98400 33333', eventName: 'Reception', eventDate: isoDaysFromToday(40), orderPrice: 50000, advance: 0 }).expect(201)).body
      await A.agent.delete(`/api/v1/bookings/${gone.id}`).expect(204)
      await jobs.run()
      expect(await names(b.id)).toEqual(['Booking confirmed', 'Payment due', 'Event reminder', 'Thank you'].sort())
      expect(await autoOf(gone.id)).toHaveLength(0)
    })

    it('a changed event date moves the unsent ones (not the booking-day one); deleting the booking cancels them', async () => {
      const b = await booking(30)
      const before = new Map((await autoOf(b.id)).map((r) => [r.defaultTemplate!.name, r.sendAt.getTime()]))
      await A.agent.patch(`/api/v1/bookings/${b.id}`).send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(35), orderPrice: 120000, advance: 20000 }).expect(200)
      expect((await jobs.run()).moved).toBe(1)
      const after = new Map((await autoOf(b.id)).map((r) => [r.defaultTemplate!.name, r.sendAt.getTime()]))
      expect(after.get('Event reminder')! - before.get('Event reminder')!).toBe(5 * DAY)
      expect(after.get('Thank you')! - before.get('Thank you')!).toBe(5 * DAY)
      expect(after.get('Booking confirmed')).toBe(before.get('Booking confirmed'))
      expect((await jobs.run()).moved).toBe(0) // once

      // Moved so close that "7 days before" is now past: cancelled, not sent late.
      await A.agent.patch(`/api/v1/bookings/${b.id}`).send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(3), orderPrice: 120000, advance: 20000 }).expect(200)
      await jobs.run()
      const pay = (await autoOf(b.id)).find((r) => r.defaultTemplate?.name === 'Payment due')!
      expect(pay).toMatchObject({ status: 'CANCELLED', error: 'The new event date put its time in the past' })

      await A.agent.delete(`/api/v1/bookings/${b.id}`).expect(204)
      expect((await autoOf(b.id)).filter((r) => r.status === 'SCHEDULED')).toHaveLength(0)
    })

    it('a fully paid booking’s payment reminder is cancelled at send time', async () => {
      const b = await booking(30)
      const pay = (await autoOf(b.id)).find((r) => r.defaultTemplate?.name === 'Payment due')!
      await A.agent.post(`/api/v1/bookings/${b.id}/payments`).send({ amount: 100000, paidOn: isoDaysFromToday(0) }).expect(201)
      await sender.run(new Date(pay.sendAt.getTime() + 1000))
      expect(await prisma.reminder.findUniqueOrThrow({ where: { id: pay.id } })).toMatchObject({ status: 'CANCELLED', error: 'Booking is fully paid' })
    })

    it('ready to send: one bell notification per studio, once', async () => {
      const b = await booking(30, B)
      const first = (await autoOf(b.id))[0]
      await sender.run(new Date(first.sendAt.getTime() + 1000))
      expect((await prisma.reminder.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('READY')
      // Every studio with automatic reminders ready is told (studio A's may be due by then too).
      expect((await jobs.run()).notifiedStudios).toBeGreaterThanOrEqual(1)
      const bell = (await B.agent.get('/api/v1/notifications').expect(200)).body.data
      expect(bell[0]).toMatchObject({ title: '1 reminder ready to send', link: '/reminders/customers' })
      expect((await jobs.run()).notifiedStudios).toBe(0)
    })

    it('master switch Off: none made, unsent ones Paused; On: future ones resume, missed ones cancelled, older bookings get none', async () => {
      const b = await booking(30)
      await A.agent.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(403)
      const off = (await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(200)).body
      expect(off.paused).toBeGreaterThan(0)
      expect((await autoOf(b.id)).every((r) => r.status === 'PAUSED')).toBe(true)
      expect((await studioList()).autoSendingOn).toBe(false)
      const whileOff = await booking(30)
      await jobs.run()
      expect(await autoOf(whileOff.id)).toHaveLength(0)
      // The scheduler never picks a paused one.
      await sender.run(new Date(Date.now() + 400 * DAY))
      expect((await autoOf(b.id)).every((r) => r.status === 'PAUSED')).toBe(true)

      // One whose time passed while off.
      const missed = (await autoOf(b.id))[0]
      await prisma.reminder.update({ where: { id: missed.id }, data: { sendAt: new Date(Date.now() - 60_000) } })
      const on = (await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: true }).expect(200)).body
      expect(on).toMatchObject({ autoSendingOn: true, cancelled: 1 })
      const rows = await autoOf(b.id)
      expect(rows.find((r) => r.id === missed.id)!.status).toBe('CANCELLED')
      expect(rows.filter((r) => r.id !== missed.id).every((r) => r.status === 'SCHEDULED' && r.nextAttemptAt.getTime() === r.sendAt.getTime())).toBe(true)
      // The booking made while it was off still gets nothing.
      await jobs.run()
      expect(await autoOf(whileOff.id)).toHaveLength(0)
      expect(await names((await booking(30)).id)).toContain('Thank you')
    })
  })
})
