import './team-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Assign team with ASSIGN_TEAM_ENABLED on (assign-team-off.e2e-spec.ts checks it off).

interface Msg {
  id: string
  kind: string
  toName: string
  phone: string
  message: string
  status: string
  error: string | null
}

describe('Assign team', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let booking: { id: string }
  let cats: { id: string; name: string }[]
  const cat = (name: string) => cats.find((c) => c.name === name)!.id
  const team = (body: Record<string, unknown>) => ({ notify: true, members: [], ...body })
  const captain = { name: 'Karthik', phone: '98400 22222' }
  const suresh = () => ({ categoryId: cat('Traditional photographer'), name: 'Suresh', phone: '98400 33333' })
  const arjun = () => ({ categoryId: cat('Candid photographer'), name: 'Arjun', phone: '98400 44444' })
  const credits = async () => (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).creditBalance

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
    booking = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, advance: 20000 }).expect(201)).body
  })
  afterAll(async () => {
    restoreTeamFlag()
    await app?.close()
  })

  it('is on in /auth/me; the two default categories are there; a new one is unique (any case)', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.assignTeam).toBe(true)
    cats = (await A.agent.get('/api/v1/team-categories').expect(200)).body
    expect(cats.map((c) => c.name)).toEqual(['Traditional photographer', 'Candid photographer'])
    const drone = (await A.agent.post('/api/v1/team-categories').send({ name: 'Drone operator' }).expect(201)).body
    await A.agent.post('/api/v1/team-categories').send({ name: '  DRONE   operator ' }).expect(409)
    await A.agent.post('/api/v1/team-categories').send({ name: 'captain' }).expect(400)
    cats = (await A.agent.get('/api/v1/team-categories').expect(200)).body
    expect(cats.map((c) => c.id)).toContain(drone.id)
    // Another studio has its own list.
    expect((await B.agent.get('/api/v1/team-categories').expect(200)).body.map((c: { name: string }) => c.name)).toEqual(['Traditional photographer', 'Candid photographer'])
  })

  it('validates: captain required, 10-digit phones, no phone twice, the studio’s own categories', async () => {
    const url = `/api/v1/bookings/${booking.id}/team`
    await A.agent.post(url).send({ members: [] }).expect(400)
    await A.agent.post(url).send(team({ captain: { name: '', phone: '98400 22222' } })).expect(400)
    await A.agent.post(url).send(team({ captain: { name: 'K', phone: '12345' } })).expect(400)
    const dup = await A.agent.post(url).send(team({ captain, members: [suresh(), { ...suresh(), name: 'Someone else' }] })).expect(400)
    expect(JSON.stringify(dup.body)).toContain('This phone is already in the team')
    const bCats = (await B.agent.get('/api/v1/team-categories').expect(200)).body
    await A.agent.post(url).send(team({ captain, members: [{ ...suresh(), categoryId: bCats[0].id }] })).expect(400)
    await A.agent.get(url).expect(404) // no team yet
  })

  it('studio isolation: another studio can’t read or assign this booking’s team', async () => {
    await B.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(404)
    await B.agent.post(`/api/v1/bookings/${booking.id}/team`).send(team({ captain })).expect(404)
  })

  let first: Msg[]
  it('Assign: the customer gets the captain only; the captain gets the customer’s phone and team; members never the customer’s phone', async () => {
    const r = (await A.agent.post(`/api/v1/bookings/${booking.id}/team`).send(team({ captain: { ...captain, saveToStaff: true }, members: [suresh(), arjun()] })).expect(201)).body
    expect(r.team.captain).toMatchObject({ name: 'Karthik', phone: '+919840022222', role: 'CAPTAIN' })
    expect(r.team.members.map((m: { name: string; category: string }) => `${m.name}:${m.category}`)).toEqual(['Suresh:Traditional photographer', 'Arjun:Candid photographer'])
    first = r.newMessages
    expect(first.map((m) => `${m.kind}:${m.toName}:${m.status}`)).toEqual(['CUSTOMER:Priya Raman:READY', 'CAPTAIN:Karthik:READY', 'MEMBER:Suresh:READY', 'MEMBER:Arjun:READY'])
    expect(r.notEnoughCredit).toBe(false)

    const [cust, cap, mem1, mem2] = first
    expect(cust.phone).toBe('+919840011111')
    expect(cust.message).toContain('Your captain is Karthik – +91 98400 22222')
    for (const s of ['Suresh', 'Arjun', '98400 33333', '98400 44444']) expect(cust.message).not.toContain(s)
    expect(cap.message).toContain('Customer: +91 98400 11111')
    expect(cap.message).toContain('Team: Suresh (Traditional photographer), Arjun (Candid photographer)')
    for (const m of [mem1, mem2]) {
      expect(m.message).toContain('Captain: Karthik – +91 98400 22222')
      expect(m.message).not.toContain('98400 11111')
    }
    // "Save to Staff list": the captain is now staff; no reminders were scheduled; credits only on Send.
    const staff = await prisma.staff.findFirstOrThrow({ where: { studioId: A.studioId, phone: '+919840022222' } })
    expect(staff).toMatchObject({ name: 'Karthik', role: 'PHOTOGRAPHER' })
    expect(r.team.captain.staffId).toBe(staff.id)
    expect(await prisma.reminder.count({ where: { OR: [{ bookingId: booking.id }, { eventBookingId: booking.id }] } })).toBe(0)
    expect(await credits()).toBe(50)
    expect((await A.agent.get(`/api/v1/team/assignments?ids=${booking.id}`).expect(200)).body).toEqual([booking.id])
    await A.agent.post(`/api/v1/bookings/${booking.id}/team`).send(team({ captain })).expect(409)
  })

  it('Send on WhatsApp: 1 credit, logged like a reminder, sent once', async () => {
    const r = (await A.agent.post(`/api/v1/team/messages/${first[0].id}/send`).expect(200)).body
    expect(r).toMatchObject({ phone: '+919840011111', message: { status: 'SENT' } })
    expect(r.text).toBe(first[0].message)
    expect(await credits()).toBe(49)
    const log = await prisma.whatsAppMessage.findFirstOrThrow({ where: { refType: 'team_message', refId: first[0].id } })
    expect(log).toMatchObject({ templateKey: 'CUSTOMER_REMINDER', toPhone: '+919840011111', credits: 1, status: 'SENT' })
    await A.agent.post(`/api/v1/team/messages/${first[0].id}/send`).expect(409)
    await B.agent.post(`/api/v1/team/messages/${first[1].id}/send`).expect(404)
  })

  it('Update: changing only a member messages only that member and the captain; the removed one’s unsent message is cancelled', async () => {
    const vijay = { categoryId: cat('Candid photographer'), name: 'Vijay', phone: '98400 55555' }
    const r = (await A.agent.put(`/api/v1/bookings/${booking.id}/team`).send(team({ captain, members: [suresh(), vijay] })).expect(200)).body
    expect(r.newMessages.map((m: Msg) => `${m.kind}:${m.toName}`)).toEqual(['CAPTAIN:Karthik', 'MEMBER:Vijay'])
    const all = (await A.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(200)).body.messages as Msg[]
    expect(all.find((m) => m.id === first[3].id)).toMatchObject({ status: 'CANCELLED', error: 'No longer in the team' }) // Arjun
    expect(all.find((m) => m.id === first[1].id)).toMatchObject({ status: 'CANCELLED', error: 'Replaced by a newer message' }) // old captain message
    expect(all.find((m) => m.id === first[2].id)!.status).toBe('READY') // Suresh unchanged: his first message stays
  })

  it('Update: changing the captain also messages the customer; nothing changed sends nothing; Notify off sends nothing', async () => {
    const vijay = { categoryId: cat('Candid photographer'), name: 'Vijay', phone: '98400 55555' }
    const r = (await A.agent.put(`/api/v1/bookings/${booking.id}/team`).send(team({ captain: { name: 'Mani', phone: '98400 66666' }, members: [suresh(), vijay] })).expect(200)).body
    expect(r.newMessages.map((m: Msg) => `${m.kind}:${m.toName}`)).toEqual(['CUSTOMER:Priya Raman', 'CAPTAIN:Mani'])
    expect(r.newMessages[0].message).toContain('Your captain is Mani – +91 98400 66666')
    const same = (await A.agent.put(`/api/v1/bookings/${booking.id}/team`).send(team({ captain: { name: 'Mani', phone: '98400 66666' }, members: [suresh(), vijay] })).expect(200)).body
    expect(same.newMessages).toEqual([])
    const quiet = (await A.agent.put(`/api/v1/bookings/${booking.id}/team`).send({ notify: false, captain: { name: 'Mani', phone: '98400 66666' }, members: [suresh()] }).expect(200)).body
    expect(quiet.newMessages).toEqual([])
  })

  it('not enough credit: the team is saved, the messages wait (Ready), sending says so', async () => {
    await prisma.studio.update({ where: { id: A.studioId }, data: { creditBalance: 1 } })
    const b2 = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Kavya', phone: '98400 77777', eventName: 'Reception', eventDate: isoDaysFromToday(10), orderPrice: 50000, advance: 0 }).expect(201)).body
    const r = (await A.agent.post(`/api/v1/bookings/${b2.id}/team`).send(team({ captain, members: [suresh()] })).expect(201)).body
    expect(r).toMatchObject({ notEnoughCredit: true, creditBalance: 1 })
    expect(r.newMessages).toHaveLength(3)
    await A.agent.post(`/api/v1/team/messages/${r.newMessages[0].id}/send`).expect(200)
    const no = await A.agent.post(`/api/v1/team/messages/${r.newMessages[1].id}/send`).expect(402)
    expect(no.body.error.code).toBe('INSUFFICIENT_CREDITS')
    const after = (await A.agent.get(`/api/v1/bookings/${b2.id}/team`).expect(200)).body.messages as Msg[]
    expect(after.find((m) => m.id === r.newMessages[1].id)).toMatchObject({ status: 'READY', error: 'No WhatsApp credit' })
    await prisma.studio.update({ where: { id: A.studioId }, data: { creditBalance: 50 } })
    await A.agent.post(`/api/v1/team/messages/${r.newMessages[1].id}/send`).expect(200) // later, after buying credit
  })

  it('Staff page: a team duty for staff members in a team', async () => {
    const karthik = await prisma.staff.findFirstOrThrow({ where: { studioId: A.studioId, phone: '+919840022222' } })
    const d = (await A.agent.get(`/api/v1/team/duties?staffIds=${karthik.id}`).expect(200)).body
    expect(d).toEqual([{ staffId: karthik.id, bookingId: expect.any(String), eventName: 'Reception', eventDate: isoDaysFromToday(10) }])
  })

  it('templates: the studio’s own wording (only allowed values), reset; the admin’s wording reaches studios without their own', async () => {
    await A.agent.put('/api/v1/team/templates/CUSTOMER').send({ body: 'Team: {team_list}' }).expect(400)
    await A.agent.put('/api/v1/team/templates/MEMBER').send({ body: 'Call {customer_phone}' }).expect(400)
    const t = (await A.agent.put('/api/v1/team/templates/CUSTOMER').send({ body: 'Hello {name}, captain {captain_name} ({captain_phone}). – {studio}' }).expect(200)).body
    expect(t.find((x: { kind: string }) => x.kind === 'CUSTOMER')).toMatchObject({ edited: true })

    const created = await createAdmin(prisma, { email: 'ops-team@wedmanage.test', name: 'Ops' })
    const admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
    await A.agent.get('/api/v1/admin/team-templates').expect(403)
    await admin.put('/api/v1/admin/team-templates/MEMBER').send({ body: 'Hi {member_name}, {category} for {event}. Captain {captain_name}. – {studio}' }).expect(200)
    const bT = (await B.agent.get('/api/v1/team/templates').expect(200)).body
    expect(bT.find((x: { kind: string }) => x.kind === 'MEMBER')).toMatchObject({ body: 'Hi {member_name}, {category} for {event}. Captain {captain_name}. – {studio}', edited: false })

    const b3 = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Meena', phone: '98400 88888', eventName: 'Engagement', eventDate: isoDaysFromToday(5), orderPrice: 10000, advance: 0 }).expect(201)).body
    const r = (await A.agent.post(`/api/v1/bookings/${b3.id}/team`).send(team({ captain, members: [suresh()] })).expect(201)).body
    expect(r.newMessages[0].message).toBe(`Hello Meena, captain Karthik (+91 98400 22222). – ${(await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).name}`)
    expect(r.newMessages[2].message).toMatch(/^Hi Suresh, Traditional photographer for Engagement\. Captain Karthik\./)
    await A.agent.delete('/api/v1/team/templates/CUSTOMER').expect(200)
  })

  it('deleting the booking removes its team; its unsent messages are cancelled', async () => {
    const all = (await A.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(200)).body.messages as Msg[]
    const ready = all.filter((m) => m.status === 'READY')
    expect(ready.length).toBeGreaterThan(0)
    await A.agent.delete(`/api/v1/bookings/${booking.id}`).expect(204)
    expect((await A.agent.get(`/api/v1/team/assignments?ids=${booking.id}`).expect(200)).body).toEqual([])
    await A.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(404)
    await A.agent.post(`/api/v1/team/messages/${ready[0].id}/send`).expect(409)
    expect((await prisma.bookingTeam.findUniqueOrThrow({ where: { bookingId: booking.id } })).deletedAt).not.toBeNull()
  })
})
