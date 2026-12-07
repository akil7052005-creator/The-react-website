import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_REMINDER_TEMPLATES, NO_CREDIT_ERROR, toIstParts, todayIST } from '@weddyzone/shared'
import { resetConfigCache } from '../src/config'
import { ReminderSenderService } from '../src/reminders/reminder-sender.service'
import { createTestApp, expectError, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

const MIN = 60_000
const DAY = 86_400_000

describe('Reminders', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let sender: ReminderSenderService
  let A: SignedUp
  let studioA = ''
  let B: SignedUp
  let templates: { id: string; name: string; audience: string; body: string; isDefault: boolean; approvalStatus: string }[]
  const tpl = (name: string) => templates.find((t) => t.name === name)!

  /** A date + time in India `minutes` from now. */
  const later = (minutes: number) => toIstParts(new Date(Date.now() + minutes * MIN))
  const credits = async (studioId = A.studioId) => (await prisma.studio.findUniqueOrThrow({ where: { id: studioId } })).creditBalance
  const reminderRow = (id: string) => prisma.reminder.findUniqueOrThrow({ where: { id } })

  const booking = (extra: Record<string, unknown> = {}) =>
    A.agent
      .post('/api/v1/bookings')
      .send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, advance: 75000, ...extra })
      .expect(201)
      .then((r) => r.body)

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    sender = app.get(ReminderSenderService)
    A = await signup(app)
    B = await signup(app)
    templates = (await A.agent.get('/api/v1/reminder-templates').expect(200)).body
    studioA = (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).name
  })
  afterAll(() => app.close())

  describe('templates', () => {
    it('every studio starts with the four default templates (Ready: no approval needed without the Business API)', () => {
      expect(templates.map((t) => [t.audience, t.name])).toEqual(DEFAULT_REMINDER_TEMPLATES.map((t) => [t.audience, t.name]))
      expect(templates.every((t) => t.isDefault && t.approvalStatus === 'READY')).toBe(true)
    })

    it('names are unique per studio and audience (any case); defaults are editable, not deletable', async () => {
      const res = await A.agent.post('/api/v1/reminder-templates').send({ name: 'payment DUE', audience: 'CUSTOMER', body: 'Hi {name}' }).expect(409)
      expect(res.body.error.fields.name).toBe('A template with this name already exists')
      // Same name for another audience is fine.
      const staffOne = (await A.agent.post('/api/v1/reminder-templates').send({ name: 'Payment due', audience: 'STAFF', body: 'Hi {staff_name}' }).expect(201)).body
      await A.agent.delete(`/api/v1/reminder-templates/${staffOne.id}`).expect(204)
      await A.agent.delete(`/api/v1/reminder-templates/${tpl('Event reminder').id}`).expect(409)
      const edited = (await A.agent.patch(`/api/v1/reminder-templates/${tpl('Event reminder').id}`).send({ name: 'Event reminder', body: 'Hi {name}, see you on {event_date}! – {studio}' }).expect(200)).body
      expect(edited.body).toContain('see you on')
      await A.agent.post('/api/v1/reminder-templates').send({ name: 'x', audience: 'CUSTOMER', body: 'y'.repeat(1001) }).expect(400)
    })
  })

  describe('bookings', () => {
    it('Due and Status follow the payments: Partly paid → Paid; no overpaying', async () => {
      const b = await booking()
      expect(b).toMatchObject({ phone: '+919840011111', orderPricePaise: 12000000, paidPaise: 7500000, advancePaise: 7500000, duePaise: 4500000, status: 'PARTLY_PAID', bookingDate: todayIST() })
      await A.agent.post(`/api/v1/bookings/${b.id}/payments`).send({ amount: 50000, paidOn: todayIST() }).expect(400)
      const paid = (await A.agent.post(`/api/v1/bookings/${b.id}/payments`).send({ amount: 45000, paidOn: todayIST() }).expect(201)).body
      expect(paid).toMatchObject({ duePaise: 0, status: 'PAID' })
      expect(paid.payments).toHaveLength(2)
      // Editing can't push the order price below what's paid.
      await A.agent.patch(`/api/v1/bookings/${b.id}`).send({ customerName: 'Priya Raman', phone: '9840011111', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 100000, advance: 75000 }).expect(400)
    })

    it('validates the form on the server', async () => {
      const res = await A.agent.post('/api/v1/bookings').send({ customerName: '', phone: '12345', eventName: 'W', eventDate: 'x', orderPrice: 0, advance: 10 }).expect(400)
      expect(Object.keys(res.body.error.fields)).toEqual(expect.arrayContaining(['customerName', 'phone', 'eventDate', 'orderPrice']))
      await A.agent.post('/api/v1/bookings').send({ customerName: 'A', phone: '9840011111', eventName: 'W', eventDate: isoDaysFromToday(1), orderPrice: 100, advance: 200 }).expect(400)
    })

    it('Event location and End date: optional, saved and edited (end ≥ event date); {location} / {end_date} in messages', async () => {
      // Its own studio, reminders days away: the other tests' lists, isolation checks and scheduler runs are not affected.
      const C = await signup(app)
      const studioB = (await prisma.studio.findUniqueOrThrow({ where: { id: C.studioId } })).name
      const send = (body: Record<string, unknown>) => C.agent.post('/api/v1/bookings').send({ customerName: 'Ravi Kumar', phone: '98400 33333', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, ...body })
      await send({ endDate: isoDaysFromToday(19) }).expect(400)
      const b = (await send({ location: ' Sri  Mahal, Chennai ', endDate: isoDaysFromToday(22) }).expect(201)).body
      expect(b).toMatchObject({ location: 'Sri Mahal, Chennai', endDate: isoDaysFromToday(22) })
      const full = (await C.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: 'Hi {name}, {event} at {location} from {event_date} to {end_date}. – {studio}', ...later(3 * 24 * 60) }).expect(201)).body
      expect(full.message).toBe(`Hi Ravi Kumar, Wedding at Sri Mahal, Chennai from ${fmt(isoDaysFromToday(20))} to ${fmt(isoDaysFromToday(22))}. – ${studioB}`)
      const cleared = (await C.agent.patch(`/api/v1/bookings/${b.id}`).send({ customerName: 'Ravi Kumar', phone: '9840033333', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, location: '', endDate: '' }).expect(200)).body
      expect(cleared).toMatchObject({ location: null, endDate: null })
      // Empty: nothing shown, never a "missing value".
      const empty = (await C.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: 'Hi {name}, your {event} on {event_date} ({location}). – {studio}', ...later(3 * 24 * 60 + 10) }).expect(201)).body
      expect(empty.message).toBe(`Hi Ravi Kumar, your Wedding on ${fmt(isoDaysFromToday(20))}. – ${studioB}`)
      // Bookings made without them keep working.
      expect((await send({ customerName: 'Old Style', phone: '98400 44444' }).expect(201)).body).toMatchObject({ location: null, endDate: null })
    })

    it('lists with search and status filter', async () => {
      await booking({ customerName: 'Unpaid Uma', phone: '98400 22222', advance: 0 })
      const unpaid = (await A.agent.get('/api/v1/bookings').query({ status: 'UNPAID' }).expect(200)).body
      expect(unpaid.data.map((b: { customerName: string }) => b.customerName)).toEqual(['Unpaid Uma'])
      expect((await A.agent.get('/api/v1/bookings').query({ status: 'PAID' }).expect(200)).body.data).toHaveLength(1)
      expect((await A.agent.get('/api/v1/bookings').query({ search: '22222' }).expect(200)).body.data[0].customerName).toBe('Unpaid Uma')
      expect((await A.agent.get('/api/v1/bookings').query({ search: 'priya' }).expect(200)).body.meta.total).toBe(1)
    })
  })

  describe('customer reminders and the sending engine', () => {
    it('a scheduled reminder becomes Ready at its time; Send on WhatsApp charges 1 credit, logs it and is never sent twice', async () => {
      const b = await booking({ advance: 20000 })
      const at = later(30)
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ templateId: tpl('Payment due').id, body: tpl('Payment due').body, ...at }).expect(201)).body
      expect(r).toMatchObject({ status: 'SCHEDULED', duePaise: 10000000, toName: 'Priya Raman' })
      expect(r.message).toBe(`Hi Priya Raman, your balance of ₹1,00,000 for your Wedding on ${fmt(isoDaysFromToday(20))} is due. Thank you! – ${studioA}`)

      expect((await sender.run(new Date())).due).toBe(0) // not yet
      const before = await credits()
      const report = await sender.run(new Date(Date.now() + 31 * MIN))
      expect(report).toMatchObject({ due: 1, ready: 1 })
      expect((await reminderRow(r.id)).status).toBe('READY')

      const sent = (await A.agent.post(`/api/v1/reminders/${r.id}/send`).expect(201)).body
      expect(sent.phone).toBe('+919840011111')
      expect(sent.text).toContain('₹1,00,000')
      expect(sent.reminder).toMatchObject({ status: 'SENT' })
      expect(await credits()).toBe(before - 1)
      const log = await prisma.whatsAppMessage.findFirstOrThrow({ where: { refType: 'reminder', refId: r.id } })
      expect(log).toMatchObject({ templateKey: 'CUSTOMER_REMINDER', credits: 1, status: 'SENT' })
      await A.agent.post(`/api/v1/reminders/${r.id}/send`).expect(409)
      expect(await credits()).toBe(before - 1)
      // Sent: no edit or delete.
      await A.agent.patch(`/api/v1/reminders/${r.id}`).send({ body: 'x', ...later(60) }).expect(409)
      await A.agent.delete(`/api/v1/reminders/${r.id}`).expect(409)
    })

    it('two scheduler runs at once lock each reminder: it is processed once', async () => {
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: tpl('Event reminder').body, ...later(5) }).expect(201)).body
      const now = new Date(Date.now() + 6 * MIN)
      const outcomes = await Promise.all([sender.process(r.id, now), sender.process(r.id, now), sender.process(r.id, now)])
      expect(outcomes.filter(Boolean)).toEqual(['ready'])
    })

    it('rejects a time in the past and a message with a value that is missing', async () => {
      const b = await booking()
      const past = toIstParts(new Date(Date.now() - 5 * MIN))
      const res = await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: 'Hi', ...past }).expect(400)
      expect(res.body.error.fields.time).toMatch(/future/)
      await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: 'Hi' }).expect(400) // no date/time, not Send now
    })

    it('a payment-due reminder is cancelled if the booking is paid by then; deleting a booking cancels its reminders', async () => {
      const b = await booking()
      const due = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: tpl('Payment due').body, ...later(10) }).expect(201)).body
      await A.agent.post(`/api/v1/bookings/${b.id}/payments`).send({ amount: 45000, paidOn: todayIST() }).expect(201)
      await sender.run(new Date(Date.now() + 11 * MIN))
      expect(await reminderRow(due.id)).toMatchObject({ status: 'CANCELLED', error: 'Booking is fully paid' })

      const b2 = await booking()
      const r2 = (await A.agent.post(`/api/v1/bookings/${b2.id}/reminders`).send({ body: tpl('Event reminder').body, ...later(10) }).expect(201)).body
      await A.agent.delete(`/api/v1/bookings/${b2.id}`).expect(204)
      expect(await reminderRow(r2.id)).toMatchObject({ status: 'CANCELLED', error: 'Booking was deleted' })
      await A.agent.get(`/api/v1/bookings/${b2.id}`).expect(404)
    })

    it('no credit: marked Failed – No WhatsApp credit, shown on the status banner', async () => {
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: tpl('Event reminder').body, ...later(10) }).expect(201)).body
      const had = await credits()
      await prisma.studio.update({ where: { id: A.studioId }, data: { creditBalance: 0 } })
      await sender.run(new Date(Date.now() + 11 * MIN))
      expect(await reminderRow(r.id)).toMatchObject({ status: 'FAILED', error: NO_CREDIT_ERROR })
      const status = (await A.agent.get('/api/v1/reminders/status').expect(200)).body
      expect(status).toMatchObject({ creditBalance: 0, autoSend: false, selectionAutoReminderDays: null })
      expect(status.noCreditFailures).toBeGreaterThanOrEqual(1)
      await prisma.studio.update({ where: { id: A.studioId }, data: { creditBalance: had } })
    })

    it('edit and delete are allowed while Scheduled', async () => {
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: tpl('Payment due').body, ...later(10) }).expect(201)).body
      const edited = (await A.agent.patch(`/api/v1/reminders/${r.id}`).send({ body: 'Hi {name}, please pay {due}. – {studio}', due: 40000, ...later(20) }).expect(200)).body
      expect(edited).toMatchObject({ duePaise: 4000000, status: 'SCHEDULED' })
      expect(edited.message).toBe(`Hi Priya Raman, please pay ₹40,000. – ${studioA}`)
      await A.agent.delete(`/api/v1/reminders/${r.id}`).expect(204)
      expect((await A.agent.get(`/api/v1/bookings/${b.id}/reminders`).expect(200)).body.reminders).toEqual([])
    })
  })

  describe('WhatsApp Business API (automatic sending)', () => {
    let fetchSpy: jest.SpyInstance | undefined
    afterEach(() => {
      fetchSpy?.mockRestore()
      delete process.env.WHATSAPP_CLOUD_TOKEN
      delete process.env.WHATSAPP_PHONE_NUMBER_ID
      resetConfigCache()
    })
    const configure = async () => {
      process.env.WHATSAPP_CLOUD_TOKEN = 'test-token'
      process.env.WHATSAPP_PHONE_NUMBER_ID = '12345'
      resetConfigCache()
      await prisma.reminderTemplate.update({ where: { id: tpl('Payment due').id }, data: { approvalStatus: 'APPROVED', providerTemplateName: 'payment_due' } })
    }
    /** The Graph API fails `failures` times, then accepts. */
    const mockGraph = (failures: number) => {
      const real = global.fetch
      let calls = 0
      fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
        if (!String(url).startsWith('https://graph.facebook.com')) return real(url, init)
        calls++
        return calls <= failures ? new Response(JSON.stringify({ error: { message: 'Temporary error' } }), { status: 500 }) : new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 })
      })
    }

    it('failures are retried with backoff and the reminder is sent (and charged) once', async () => {
      await configure()
      mockGraph(2)
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ templateId: tpl('Payment due').id, body: tpl('Payment due').body, ...later(10) }).expect(201)).body
      const before = await credits()
      let t = Date.now() + 11 * MIN
      expect((await sender.run(new Date(t))).retried).toBe(1)
      expect(await reminderRow(r.id)).toMatchObject({ status: 'SCHEDULED', attempts: 1 })
      expect((await sender.run(new Date(t + 30_000))).due).toBe(0) // backoff: not before 1 minute
      t += 2 * MIN
      expect((await sender.run(new Date(t))).retried).toBe(1)
      t += 6 * MIN
      expect((await sender.run(new Date(t))).sent).toBe(1)
      expect(await reminderRow(r.id)).toMatchObject({ status: 'SENT', attempts: 3 })
      expect(await credits()).toBe(before - 1)
      // The approved template's values, in order.
      const body = JSON.parse(String(fetchSpy!.mock.calls.at(-1)![1]!.body))
      expect(body.template.name).toBe('payment_due')
      expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(['Priya Raman', '₹45,000', 'Wedding', fmt(isoDaysFromToday(20)), studioA])
    })

    it('after 3 failed attempts it is Failed with the reason, and nothing is charged', async () => {
      await configure()
      mockGraph(99)
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ templateId: tpl('Payment due').id, body: tpl('Payment due').body, ...later(10) }).expect(201)).body
      const before = await credits()
      let t = Date.now() + 11 * MIN
      for (const step of [0, 2, 6]) {
        t += step * MIN
        await sender.run(new Date(t))
      }
      expect(await reminderRow(r.id)).toMatchObject({ status: 'FAILED', attempts: 3 })
      expect((await reminderRow(r.id)).error).toMatch(/Temporary error/)
      expect(await credits()).toBe(before)
      await prisma.reminderTemplate.update({ where: { id: tpl('Payment due').id }, data: { approvalStatus: 'READY', providerTemplateName: null } })
    })
  })

  describe('staff', () => {
    it('reminders to a staff member (and "also send to"), with the upcoming duty; deleting cancels', async () => {
      const arun = (await A.agent.post('/api/v1/staff').send({ name: 'Arun', phone: '98400 33333', role: 'PHOTOGRAPHER', dayRate: 3000 }).expect(201)).body
      const kavi = (await A.agent.post('/api/v1/staff').send({ name: 'Kavi', phone: '98400 44444', role: 'VIDEOGRAPHER' }).expect(201)).body
      expect(arun).toMatchObject({ phone: '+919840033333', dayRatePaise: 300000, upcomingDuty: null })
      const event = await booking({ customerName: 'Meera', eventName: 'Reception', eventDate: isoDaysFromToday(4) })
      const duty = tpl('Duty reminder')
      // Missing venue / report time → blocked, saying which.
      const miss = await A.agent.post(`/api/v1/staff/${arun.id}/reminders`).send({ templateId: duty.id, body: duty.body, bookingId: event.id, ...later(10) }).expect(400)
      expect(miss.body.error.fields.body).toBe('Missing values: Venue ({venue}), Report time ({report_time})')
      const made = (await A.agent
        .post(`/api/v1/staff/${arun.id}/reminders`)
        .send({ templateId: duty.id, body: duty.body, bookingId: event.id, venue: 'Sri Mahal', reportTime: '7:30 AM', alsoStaffIds: [kavi.id], ...later(10) })
        .expect(201)).body
      expect(made).toHaveLength(2)
      expect(made[1].message).toBe(`Hi Kavi, you have Reception duty on ${fmt(isoDaysFromToday(4))} at Sri Mahal. Please report by 7:30 AM. – ${studioA}`)
      const list = (await A.agent.get('/api/v1/staff').expect(200)).body.data
      expect(list.find((s: { name: string }) => s.name === 'Arun').upcomingDuty).toMatchObject({ eventName: 'Reception', eventDate: isoDaysFromToday(4) })
      await A.agent.delete(`/api/v1/staff/${kavi.id}`).expect(204)
      expect(await reminderRow(made[1].id)).toMatchObject({ status: 'CANCELLED', error: 'Staff member was deleted' })
      expect((await reminderRow(made[0].id)).status).toBe('SCHEDULED')
    })
  })

  describe('photo selection', () => {
    let sel: { id: string }
    beforeAll(async () => {
      const client = (await A.agent.post('/api/v1/clients').send({ name: 'Divya', phone: '98400 55555', city: 'Chennai' }).expect(201)).body
      const event = (await A.agent.post('/api/v1/events').send({ clientId: client.id, title: 'Wedding', type: 'WEDDING', date: isoDaysFromToday(3), venue: 'Hall', city: 'Chennai' }).expect(201)).body
      sel = (await A.agent.post('/api/v1/selections').send({ eventId: event.id, quota: 5, deadline: isoDaysFromToday(10) }).expect(201)).body
    })
    const body = () => tpl('Selection pending').body

    it('needs the photos sent first; auto-repeat creates the reminders; they stop once photos are selected', async () => {
      const ctx0 = (await A.agent.get(`/api/v1/photo-selection/${sel.id}/reminders`).expect(200)).body
      expect(ctx0.selection).toMatchObject({ sent: false, done: false, phone: '+919840055555' })
      await A.agent.post(`/api/v1/photo-selection/${sel.id}/reminders`).send({ body: body(), sendNow: true }).expect(409)

      await A.agent.post(`/api/v1/selections/${sel.id}/mark-shared`).expect(200)
      const made = (await A.agent.post(`/api/v1/photo-selection/${sel.id}/reminders`).send({ body: body(), ...later(10), repeat: { everyDays: 2, times: 3 } }).expect(201)).body
      expect(made).toHaveLength(3)
      expect(made[0].message).toMatch(/^Hi Divya, your Wedding photos are waiting! .*\/select\/.+ \(Code: .+\)\. Gallery open till .+ – /)
      expect(new Date(made[2].sendAt).getTime() - new Date(made[0].sendAt).getTime()).toBe(4 * DAY)

      await sender.run(new Date(Date.now() + 11 * MIN))
      expect((await reminderRow(made[0].id)).status).toBe('READY')
      expect((await reminderRow(made[1].id)).status).toBe('SCHEDULED')
      // The customer submits: the rest are stopped.
      await prisma.selection.update({ where: { id: sel.id }, data: { status: 'SUBMITTED', submittedAt: new Date() } })
      await sender.run(new Date(Date.now() + 5 * DAY))
      const after = (await A.agent.get(`/api/v1/photo-selection/${sel.id}/reminders`).expect(200)).body
      expect(after.selection.done).toBe(true)
      expect(after.reminders.map((r: { status: string }) => r.status)).toEqual(['READY', 'CANCELLED', 'CANCELLED'])
      expect(after.reminders[1].error).toBe('Photos already selected')
      await A.agent.post(`/api/v1/reminders/${made[0].id}/send`).expect(409) // selected: not sent
      // After the submission an update about the editing can still be sent; it goes only while the selection stays submitted.
      const update = (await A.agent.post(`/api/v1/photo-selection/${sel.id}/reminders`).send({ body: 'Hi {name}, your photos are being edited.', sendNow: true }).expect(201)).body
      expect((await reminderRow(update[0].id)).vars).toEqual({ phase: 'after' })
    })

    it('studio default: off unless turned on; then one automatic reminder X days after sending', async () => {
      const client = (await A.agent.post('/api/v1/clients').send({ name: 'Lakshmi', phone: '98400 66666', city: 'Chennai' }).expect(201)).body
      const event = (await A.agent.post('/api/v1/events').send({ clientId: client.id, title: 'Engagement', type: 'ENGAGEMENT', date: isoDaysFromToday(3), venue: 'Hall', city: 'Chennai' }).expect(201)).body
      const s2 = (await A.agent.post('/api/v1/selections').send({ eventId: event.id, quota: 5, deadline: isoDaysFromToday(10) }).expect(201)).body
      await A.agent.post(`/api/v1/selections/${s2.id}/mark-shared`).expect(200)
      await prisma.selection.update({ where: { id: s2.id }, data: { sharedAt: new Date(Date.now() - 4 * DAY) } })
      expect((await sender.run()).autoCreated).toBe(0) // off by default

      const st = (await A.agent.patch('/api/v1/reminders/settings').send({ selectionAutoReminderDays: 3 }).expect(200)).body
      expect(st.selectionAutoReminderDays).toBe(3)
      expect((await sender.run()).autoCreated).toBe(1)
      expect((await sender.run()).autoCreated).toBe(0) // only once
      const rows = await prisma.reminder.findMany({ where: { selectionId: s2.id } })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ auto: true, status: 'READY', phone: '+919840066666' })
      await A.agent.patch('/api/v1/reminders/settings').send({ selectionAutoReminderDays: null }).expect(200)
    })
  })

  describe('studio isolation', () => {
    it("studio B can't see or change studio A's bookings, staff, templates, projects or reminders", async () => {
      const b = await booking()
      const r = (await A.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: tpl('Event reminder').body, ...later(30) }).expect(201)).body
      const staff = (await A.agent.post('/api/v1/staff').send({ name: 'Ravi', phone: '98400 77777', role: 'EDITOR' }).expect(201)).body
      const sel = (await prisma.selection.findFirstOrThrow({ where: { studioId: A.studioId } })).id
      const edit = { customerName: 'X', phone: '9840099999', eventName: 'X', eventDate: isoDaysFromToday(5), orderPrice: 1 }

      for (const res of [
        await B.agent.get(`/api/v1/bookings/${b.id}`),
        await B.agent.patch(`/api/v1/bookings/${b.id}`).send(edit),
        await B.agent.delete(`/api/v1/bookings/${b.id}`),
        await B.agent.post(`/api/v1/bookings/${b.id}/payments`).send({ amount: 1, paidOn: todayIST() }),
        await B.agent.get(`/api/v1/bookings/${b.id}/reminders`),
        await B.agent.post(`/api/v1/bookings/${b.id}/reminders`).send({ body: 'Hi', sendNow: true }),
        await B.agent.patch(`/api/v1/staff/${staff.id}`).send({ name: 'X', phone: '9840099999', role: 'OTHER' }),
        await B.agent.delete(`/api/v1/staff/${staff.id}`),
        await B.agent.get(`/api/v1/staff/${staff.id}/reminders`),
        await B.agent.patch(`/api/v1/reminder-templates/${tpl('Event reminder').id}`).send({ name: 'X', body: 'Y' }),
        await B.agent.delete(`/api/v1/reminder-templates/${tpl('Event reminder').id}`),
        await B.agent.get(`/api/v1/photo-selection/${sel}/reminders`),
        await B.agent.post(`/api/v1/photo-selection/${sel}/reminders`).send({ body: 'Hi', sendNow: true }),
        await B.agent.patch(`/api/v1/reminders/${r.id}`).send({ body: 'X', sendNow: true }),
        await B.agent.delete(`/api/v1/reminders/${r.id}`),
        await B.agent.post(`/api/v1/reminders/${r.id}/send`),
      ]) {
        expect(res.status).toBe(404)
        expectError(res.body, 'NOT_FOUND')
      }
      // B's own lists don't include A's records, and B's reminders can't use A's template or staff.
      expect((await B.agent.get('/api/v1/bookings').expect(200)).body.meta.total).toBe(0)
      expect((await B.agent.get('/api/v1/staff').expect(200)).body.meta.total).toBe(0)
      const bTemplates = (await B.agent.get('/api/v1/reminder-templates').expect(200)).body
      expect(bTemplates.some((t: { id: string }) => t.id === tpl('Event reminder').id)).toBe(false)
      const bBooking = (await B.agent.post('/api/v1/bookings').send({ ...edit, orderPrice: 100 }).expect(201)).body
      await B.agent.post(`/api/v1/bookings/${bBooking.id}/reminders`).send({ templateId: tpl('Event reminder').id, body: 'Hi', sendNow: true }).expect(400)
      const bStaff = (await B.agent.post('/api/v1/staff').send({ name: 'Z', phone: '9840088888', role: 'OTHER' }).expect(201)).body
      await B.agent.post(`/api/v1/staff/${bStaff.id}/reminders`).send({ body: 'Hi', alsoStaffIds: [staff.id], sendNow: true }).expect(404)
      await B.agent.post(`/api/v1/staff/${bStaff.id}/reminders`).send({ body: 'Hi', bookingId: b.id, sendNow: true }).expect(404)
      // And A's reminder is untouched.
      expect(await reminderRow(r.id)).toMatchObject({ status: 'SCHEDULED', deletedAt: null })
    })
  })
})

/** "2026-11-22" → "22 Nov 2026" (as in the messages). */
function fmt(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`
}
