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
      'PHOTO_SELECTION:Photos sent:AUTO',
      'PHOTO_SELECTION:Gallery closing soon:AUTO',
      'PHOTO_SELECTION:Selection received:AUTO',
      'PHOTO_SELECTION:Editing update:AUTO',
      'TEAM:Team assigned:MANUAL',
    ])
    expect((await adminList()).templates).toHaveLength(13)
    expect(await adminTpl('Team assigned')).toMatchObject({ timingType: 'ON_TEAM_ASSIGNED', days: 0, active: true })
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

    it('Team templates: sent when the team is assigned (only that timing), Auto or Manual; deleting one keeps no copies', async () => {
      const team = form({ name: 'Team briefing', type: 'TEAM', message: 'Hi {member_name}, {role} for {event}. – {studio}', timingType: 'ON_TEAM_ASSIGNED', days: 3, sendingMode: 'AUTO' })
      await admin.post('/api/v1/admin/default-templates').send({ ...team, timingType: 'BEFORE_EVENT' }).expect(400)
      await admin.post('/api/v1/admin/default-templates').send(form({ name: 'Wrong', timingType: 'ON_TEAM_ASSIGNED' })).expect(400) // a Customer template
      const t = (await admin.post('/api/v1/admin/default-templates').send(team).expect(201)).body
      expect(t).toMatchObject({ type: 'TEAM', timingType: 'ON_TEAM_ASSIGNED', days: 0, sendingMode: 'AUTO' })
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ message: 'Hi {member_name}, our team for {event}. – {studio}' }).expect(200)
      expect((await admin.delete(`/api/v1/admin/default-templates/${t.id}`).expect(200)).body.keptCopies).toBe(0)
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

    it('Team assigned: the studio can edit it and switch it Auto, but not give it a day timing', async () => {
      const t = (await studioTpl('Team assigned'))!
      expect(t).toMatchObject({ type: 'TEAM', timingType: 'ON_TEAM_ASSIGNED', sendingMode: 'MANUAL', active: true })
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ timingType: 'BEFORE_EVENT', days: 2 }).expect(400)
      const pay = (await studioTpl('Payment due'))!
      await A.agent.put(`/api/v1/default-templates/${pay.id}/override`).send({ timingType: 'ON_TEAM_ASSIGNED' }).expect(400)
      // Left Auto for A: the next test shows a new booking still gets only its Customer reminders.
      expect((await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ sendingMode: 'AUTO' }).expect(200)).body.sendingMode).toBe('AUTO')
      expect((await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ message: "Hi {member_name}, you're our {role} for {event}. – {studio}" }).expect(200)).body).toMatchObject({ edited: true, timingType: 'ON_TEAM_ASSIGNED' })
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

    it('a time that has passed ("2 days before" for an event tomorrow) is made Overdue, not skipped; the studio’s Auto/Manual choice counts', async () => {
      const tomorrow = await booking(1)
      expect(await names(tomorrow.id)).toEqual(['Booking confirmed', 'Event reminder', 'Thank you'])
      expect((await autoOf(tomorrow.id)).find((r) => r.defaultTemplate?.name === 'Event reminder')!.status).toBe('OVERDUE')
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
  describe('photo selection reminders', () => {
    const MIN = 60_000
    const newSelection = async (name: string, deadlineDays: number, phone = '98400 77777') => {
      const client = (await A.agent.post('/api/v1/clients').send({ name, phone, city: 'Chennai' }).expect(201)).body
      const event = (await A.agent.post('/api/v1/events').send({ clientId: client.id, title: 'Wedding', type: 'WEDDING', date: isoDaysFromToday(3), venue: 'Hall', city: 'Chennai' }).expect(201)).body
      const sel = (await A.agent.post('/api/v1/selections').send({ eventId: event.id, quota: 5, deadline: isoDaysFromToday(deadlineDays) }).expect(201)).body as { id: string }
      return sel
    }
    const autoRows = (selectionId: string) => prisma.reminder.findMany({ where: { selectionId, source: 'auto' }, include: { defaultTemplate: true }, orderBy: { createdAt: 'asc' } })
    const autoNames = async (selectionId: string) => (await autoRows(selectionId)).map((r) => r.defaultTemplate?.name).sort()

    it('timings: only Photo selection templates take them; Auto only with them', async () => {
      const ok = form({ name: 'Edit done', type: 'PHOTO_SELECTION', timingType: 'AFTER_SUBMITTED', days: 14, sendingMode: 'AUTO' })
      expect((await admin.post('/api/v1/admin/default-templates').send(ok).expect(201)).body).toMatchObject({ timingType: 'AFTER_SUBMITTED', days: 14, sendingMode: 'AUTO' })
      // Not for a Customer template.
      await admin.post('/api/v1/admin/default-templates').send(form({ name: 'Wrong', timingType: 'AFTER_SENT', days: 1 })).expect(400)
      // A booking timing on a Photo selection template can't be Auto.
      expect((await admin.post('/api/v1/admin/default-templates').send(form({ name: 'Booking based', type: 'PHOTO_SELECTION', timingType: 'BEFORE_EVENT', days: 2, sendingMode: 'AUTO' })).expect(201)).body.sendingMode).toBe('MANUAL')
      const sel = await adminTpl('Selection pending')
      await A.agent.put(`/api/v1/default-templates/${sel.id}/override`).send({ sendingMode: 'AUTO' }).expect(400)
      await A.agent.put(`/api/v1/default-templates/${sel.id}/override`).send({ timingType: 'AFTER_SENT', days: 1, sendingMode: 'AUTO' }).expect(200)
      await A.agent.delete(`/api/v1/default-templates/${sel.id}/override`).expect(200)
      // A photo timing can't be put on a Staff template by a studio either.
      await A.agent.put(`/api/v1/default-templates/${(await adminTpl('Duty reminder')).id}/override`).send({ timingType: 'AFTER_SENT' }).expect(400)
      await admin.delete(`/api/v1/admin/default-templates/${(await adminTpl('Edit done')).id}`).expect(200)
      await admin.delete(`/api/v1/admin/default-templates/${(await adminTpl('Booking based')).id}`).expect(200)
    })

    it('photos sent → a reminder right away; the closing one the day before; submitted → "received" now and the editing update later', async () => {
      const day = isoDaysFromToday(10)
      const sel = await newSelection('Meena', 10)
      // Not sent yet: nothing.
      await jobs.run()
      expect(await autoNames(sel.id)).toEqual([])

      await A.agent.post(`/api/v1/selections/${sel.id}/mark-shared`).expect(200)
      await jobs.run()
      expect(await autoNames(sel.id)).toEqual(['Photos sent'])
      const sent = (await autoRows(sel.id))[0]
      expect(sent).toMatchObject({ type: 'PHOTO_SELECTION', toName: 'Meena', status: 'SCHEDULED' })
      expect(Math.abs(sent.sendAt.getTime() - Date.now())).toBeLessThan(2 * MIN)
      expect(sent.vars).toBeNull()
      // Never twice.
      await jobs.run()
      expect(await autoNames(sel.id)).toEqual(['Photos sent'])

      // The day before the closing reminder is due (2 days before the gallery closes, 10 AM): it is made.
      const before = new Date(`${day}T00:00:00+05:30`).getTime() - 2 * DAY + 10 * 3_600_000 - 6 * 3_600_000
      await jobs.run(new Date(before))
      expect(await autoNames(sel.id)).toEqual(['Gallery closing soon', 'Photos sent'])
      const closing = (await autoRows(sel.id)).find((r) => r.defaultTemplate?.name === 'Gallery closing soon')!
      expect(toIstParts(closing.sendAt)).toMatchObject({ date: isoDaysFromToday(8), time: '10:00' })

      // The customer submits.
      await prisma.selection.update({ where: { id: sel.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } })
      await jobs.run()
      expect(await autoNames(sel.id)).toEqual(['Editing update', 'Gallery closing soon', 'Photos sent', 'Selection received'])
      const rows = await autoRows(sel.id)
      const received = rows.find((r) => r.defaultTemplate?.name === 'Selection received')!
      const update = rows.find((r) => r.defaultTemplate?.name === 'Editing update')!
      expect(received.vars).toEqual({ phase: 'after' })
      expect(Math.abs(received.sendAt.getTime() - Date.now())).toBeLessThan(2 * MIN)
      expect(toIstParts(update.sendAt)).toMatchObject({ date: isoDaysFromToday(7), time: '11:00' })

      // Sending: "please select" ones are stopped, the editing ones go (Ready to send).
      await prisma.reminder.update({ where: { id: closing.id }, data: { sendAt: new Date(Date.now() - MIN), nextAttemptAt: new Date(Date.now() - MIN) } })
      await sender.run(new Date(Date.now() + 2 * MIN))
      const after = Object.fromEntries((await autoRows(sel.id)).map((r) => [r.defaultTemplate?.name, r.status]))
      expect(after['Gallery closing soon']).toBe('CANCELLED')
      expect(after['Selection received']).toBe('READY')
      expect(after['Editing update']).toBe('SCHEDULED')
      // The studio sees them in the project's reminders, and can send an update by hand after the submission.
      const ctx = (await A.agent.get(`/api/v1/photo-selection/${sel.id}/reminders`).expect(200)).body
      expect(ctx.selection.done).toBe(true)
      expect(ctx.reminders.some((r: { auto: boolean; message: string }) => r.auto && /received your photo selection/.test(r.message))).toBe(true)
    })

    it('an old project, a project without a number, a studio that turned a template off, and auto-sending Off get nothing', async () => {
      const old = await newSelection('Old', 10)
      await A.agent.post(`/api/v1/selections/${old.id}/mark-shared`).expect(200)
      await prisma.selection.update({ where: { id: old.id }, data: { sharedAt: new Date(Date.now() - 5 * DAY) } })
      await jobs.run()
      // Shared before the templates existed: only the closing reminder could apply, and it is days away.
      expect(await autoNames(old.id)).toEqual([])

      const t = await adminTpl('Photos sent')
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ active: false }).expect(200)
      const off = await newSelection('Off', 10)
      await A.agent.post(`/api/v1/selections/${off.id}/mark-shared`).expect(200)
      await jobs.run()
      expect(await autoNames(off.id)).toEqual([])
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ active: null }).expect(200)

      await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(200)
      const paused = await newSelection('Paused', 10)
      await A.agent.post(`/api/v1/selections/${paused.id}/mark-shared`).expect(200)
      await jobs.run()
      expect(await autoNames(paused.id)).toEqual([])
      await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: true }).expect(200)
    })

    it('a studio can edit the message of a photo default; the reminder uses its copy', async () => {
      const t = await adminTpl('Photos sent')
      await A.agent.put(`/api/v1/default-templates/${t.id}/override`).send({ message: 'Hi {name}, pick your photos: {gallery_link}' }).expect(200)
      const sel = await newSelection('Copy', 10)
      await A.agent.post(`/api/v1/selections/${sel.id}/mark-shared`).expect(200)
      await jobs.run()
      expect((await autoRows(sel.id))[0].body).toBe('Hi {name}, pick your photos: {gallery_link}')
      await A.agent.delete(`/api/v1/default-templates/${t.id}/override`).expect(200)
    })

    it('a platform set up before these defaults gets them once; one the admin deletes does not come back', async () => {
      const keys = ['SELECTION_PHOTOS_SENT', 'SELECTION_CLOSING', 'SELECTION_RECEIVED', 'SELECTION_EDITING_UPDATE']
      await prisma.defaultTemplate.deleteMany({ where: { seedKey: { in: keys } } })
      const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'default_templates' } })
      const { seeded: _gone, ...older } = row.value as Record<string, unknown>
      await prisma.platformSetting.update({ where: { key: 'default_templates' }, data: { value: older as never } })
      const names = async () => (await adminList()).templates.filter((t) => t.type === 'PHOTO_SELECTION').map((t) => t.name)
      expect(await names()).toEqual(expect.arrayContaining(['Photos sent', 'Gallery closing soon', 'Selection received', 'Editing update']))
      await admin.delete(`/api/v1/admin/default-templates/${(await adminTpl('Editing update')).id}`).expect(200)
      expect(await names()).not.toContain('Editing update')
      // Turning auto-sending Off and On keeps the memory.
      await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: false }).expect(200)
      await admin.put('/api/v1/admin/default-templates/settings/auto-sending').send({ on: true }).expect(200)
      expect(await names()).not.toContain('Editing update')
    })
  })

})
