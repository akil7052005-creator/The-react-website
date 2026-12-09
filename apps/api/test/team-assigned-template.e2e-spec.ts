import './dt-flag-on'
import './team-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DefaultTemplatesJobsService } from '../src/default-templates/default-templates-jobs.service'
import { restoreDtFlag } from './dt-flag'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// The "Team assigned" Team template (default templates and Assign team on): when Assign team is saved, one
// message per new or changed person (Captain and members), kept with the reminders; Manual = Ready to send,
// Auto = through the scheduler. While it is on, it replaces the Captain/member "Duty assigned" messages;
// the customer's message is unchanged. Customer reminders are not touched.

interface Msg {
  id: string
  kind: string
  toName: string
  phone: string
  message: string
  status: string
  error: string | null
  source?: string
}

describe('"Team assigned" Team template', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let tplId = ''
  let cats: { id: string; name: string }[]
  const cat = (name: string) => cats.find((c) => c.name === name)!.id
  const captain = { name: 'Karthik', phone: '98400 22222' }
  const suresh = () => ({ categoryId: cat('Traditional photographer'), name: 'Suresh', phone: '98400 33333' })
  const arjun = () => ({ categoryId: cat('Candid photographer'), name: 'Arjun', phone: '98400 44444' })
  const vijay = () => ({ categoryId: cat('Candid photographer'), name: 'Vijay', phone: '98400 55555' })
  const credits = async () => (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).creditBalance
  const newBooking = async (name = 'Priya Raman') =>
    (await A.agent.post('/api/v1/bookings').send({ customerName: name, phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, advance: 20000 }).expect(201)).body as { id: string }
  const assign = async (bookingId: string, body: Record<string, unknown>, method: 'post' | 'put' = 'post') =>
    (await A.agent[method](`/api/v1/bookings/${bookingId}/team`).send({ notify: true, members: [], ...body }).expect(method === 'post' ? 201 : 200)).body as { newMessages: Msg[]; team: { messages: Msg[] } }
  const fromTemplate = (bookingId: string) => prisma.reminder.findMany({ where: { eventBookingId: bookingId, vars: { path: ['team'], equals: true } }, orderBy: { createdAt: 'asc' } })
  const override = (body: Record<string, unknown>) => A.agent.put(`/api/v1/default-templates/${tplId}/override`).send(body).expect(200)

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
    cats = (await A.agent.get('/api/v1/team-categories').expect(200)).body
    const list = (await A.agent.get('/api/v1/default-templates').expect(200)).body as { templates: { id: string; name: string; type: string; sendingMode: string; active: boolean }[] }
    const t = list.templates.find((x) => x.name === 'Team assigned')!
    expect(t).toMatchObject({ type: 'TEAM', sendingMode: 'MANUAL', active: true })
    tplId = t.id
  })
  afterAll(async () => {
    restoreDtFlag()
    restoreTeamFlag()
    await app?.close()
  })

  let booking: { id: string }

  it('assign: the Captain and each member get one "Team assigned" message, Ready to send; the customer still gets its own', async () => {
    booking = await newBooking()
    const customerBefore = await prisma.reminder.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' } })
    const r = await assign(booking.id, { captain: { ...captain, saveToStaff: true }, members: [suresh(), arjun()] })
    const mine = r.newMessages.filter((m) => m.source === 'template')
    expect(mine.map((m) => `${m.kind}:${m.toName}:${m.status}`)).toEqual(['CAPTAIN:Karthik:READY', 'MEMBER:Suresh:READY', 'MEMBER:Arjun:READY'])
    expect(mine[0].message).toMatch(/^Hi Karthik, you've been assigned as Captain for Wedding on \d{1,2} \w{3} \d{4}\. Customer: Priya Raman, contact: \+91 98400 11111\. – .+$/)
    expect(mine[1].message).toContain("you've been assigned as Traditional photographer for Wedding")
    expect(mine[2].message).toContain('Customer: Priya Raman, contact: +91 98400 11111')
    // The customer's own message is still made; the Captain/member "Duty assigned" ones are not.
    expect(r.newMessages.filter((m) => m.source !== 'template').map((m) => m.kind)).toEqual(['CUSTOMER'])
    expect((await prisma.bookingTeamMessage.findMany({ where: { phone: { in: ['+919840022222', '+919840033333'] } } })).length).toBe(0)
    // Kept with the reminders (Staff type, the booking's event), from the template, not tied to the customer's reminders.
    const rows = await fromTemplate(booking.id)
    expect(rows.map((x) => `${x.type}:${x.status}:${x.source}:${x.defaultTemplateId === tplId}:${x.bookingId}`)).toEqual(Array(3).fill('STAFF:READY:manual:true:null'))
    expect(await prisma.reminder.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' } })).toEqual(customerBefore)
    // The team's messages list them too.
    const team = (await A.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(200)).body as { messages: Msg[] }
    expect(team.messages.filter((m) => m.source === 'template')).toHaveLength(3)
  })

  it('edit: only the new person gets one; unchanged people nothing; a removed person’s unsent one is cancelled', async () => {
    const r = await assign(booking.id, { captain, members: [suresh(), vijay()] }, 'put')
    expect(r.newMessages.map((m) => `${m.kind}:${m.toName}`)).toEqual(['MEMBER:Vijay'])
    const rows = await fromTemplate(booking.id)
    expect(rows.map((x) => `${x.toName}:${x.status}`)).toEqual(['Karthik:READY', 'Suresh:READY', 'Arjun:CANCELLED', 'Vijay:READY'])
    expect(rows.find((x) => x.toName === 'Arjun')!.error).toBe('No longer in the team')
    // The same team again: nobody.
    expect((await assign(booking.id, { captain, members: [suresh(), vijay()] }, 'put')).newMessages).toEqual([])
    // Suresh moved to another role: only Suresh, and his unsent one is replaced.
    const moved = await assign(booking.id, { captain, members: [{ ...suresh(), categoryId: cat('Candid photographer') }, vijay()] }, 'put')
    expect(moved.newMessages.map((m) => `${m.toName}:${m.message.includes('as Candid photographer')}`)).toEqual(['Suresh:true'])
    expect((await fromTemplate(booking.id)).filter((x) => x.toName === 'Suresh').map((x) => x.status)).toEqual(['CANCELLED', 'READY'])
  })

  it('Send on WhatsApp: 1 credit, Sent; the Captain on the Staff list sees it under Team members', async () => {
    const ready = (await fromTemplate(booking.id)).find((x) => x.toName === 'Karthik' && x.status === 'READY')!
    const before = await credits()
    const sent = (await A.agent.post(`/api/v1/reminders/${ready.id}/send`).expect(201)).body as { text: string; phone: string }
    expect(sent).toMatchObject({ phone: '+919840022222' })
    expect(sent.text).toContain("you've been assigned as Captain")
    expect(await credits()).toBe(before - 1)
    const team = (await A.agent.get(`/api/v1/bookings/${booking.id}/team`).expect(200)).body as { messages: Msg[] }
    expect(team.messages.find((m) => m.id === ready.id)!.status).toBe('SENT')
    const staff = (await prisma.staff.findFirstOrThrow({ where: { studioId: A.studioId, phone: '+919840022222' } })).id
    const theirs = (await A.agent.get(`/api/v1/staff/${staff}/reminders`).expect(200)).body.reminders as { id: string; status: string; message: string }[]
    expect(theirs.find((x) => x.id === ready.id)).toMatchObject({ status: 'SENT' })
  })

  it('Auto: made and sent through the scheduler at once (Ready to send without WhatsApp Business), with a bell to the Team tab', async () => {
    await override({ sendingMode: 'AUTO' })
    const b = await newBooking('Anu Devi')
    const r = await assign(b.id, { captain, members: [arjun()] })
    expect(r.newMessages.filter((m) => m.source === 'template').map((m) => `${m.toName}:${m.status}`)).toEqual(['Karthik:READY', 'Arjun:READY'])
    expect((await fromTemplate(b.id)).map((x) => x.source)).toEqual(['auto', 'auto'])
    await app.get(DefaultTemplatesJobsService).run()
    const bell = await prisma.notification.findFirst({ where: { studioId: A.studioId, link: '/reminders/team' } })
    expect(bell?.title).toBe('2 reminders ready to send')
    await override({ sendingMode: null })
  })

  it('Off for the studio: the old Captain/member "Duty assigned" messages come back; Notify off: nothing', async () => {
    await override({ active: false })
    const b = await newBooking('Meena K')
    const r = await assign(b.id, { captain, members: [arjun()] })
    expect(r.newMessages.map((m) => `${m.kind}:${m.source ?? 'team'}`)).toEqual(['CUSTOMER:team', 'CAPTAIN:team', 'MEMBER:team'])
    expect(await fromTemplate(b.id)).toHaveLength(0)
    await override({ active: null })

    const quiet = await newBooking('Lakshmi S')
    expect((await assign(quiet.id, { captain, members: [arjun()], notify: false })).newMessages).toEqual([])
    expect(await fromTemplate(quiet.id)).toHaveLength(0)
  })

  it('Reminders → Team → Add reminder: a one-off to someone in the team, now or scheduled (cancellable); not to anyone else', async () => {
    const b = await newBooking('Revathi M')
    await assign(b.id, { captain, members: [suresh()] })
    const url = `/api/v1/bookings/${b.id}/team/reminders`
    await A.agent.post(url).send({ phone: '98400 99999', body: 'Hi', sendNow: true }).expect(400) // not in this team
    await A.agent.post(url).send({ phone: '98400 33333', body: 'Hi', sendNow: false, date: isoDaysFromToday(-1), time: '10:00' }).expect(400) // past
    await A.agent.post(url).send({ phone: '98400 33333', body: 'Hi', sendNow: false }).expect(400) // no date or time
    const now = (await A.agent.post(url).send({ phone: '98400 33333', body: 'Hi {member_name}, report by 6 AM as {role} for {name}. – {studio}', sendNow: true }).expect(201)).body as Msg
    expect(now).toMatchObject({ kind: 'MEMBER', toName: 'Suresh', status: 'READY', source: 'template' })
    expect(now.message).toMatch(/^Hi Suresh, report by 6 AM as Traditional photographer for Revathi M\. – .+$/)
    const later = (await A.agent.post(url).send({ phone: '98400 22222', body: 'Hi {member_name}, tomorrow’s plan', sendNow: false, date: isoDaysFromToday(1), time: '09:00' }).expect(201)).body as Msg
    expect(later).toMatchObject({ kind: 'CAPTAIN', toName: 'Karthik', status: 'SCHEDULED', message: 'Hi Karthik, tomorrow’s plan' })
    // Listed with the team's messages; stored like the template ones but from no template.
    const team = (await A.agent.get(`/api/v1/bookings/${b.id}/team`).expect(200)).body as { messages: Msg[] }
    expect(team.messages.filter((m) => m.id === now.id || m.id === later.id)).toHaveLength(2)
    expect(await prisma.reminder.findUniqueOrThrow({ where: { id: now.id } })).toMatchObject({ type: 'STAFF', eventBookingId: b.id, bookingId: null, source: 'manual', defaultTemplateId: null })
    // A scheduled one can be cancelled before it goes; a ready one is sent with Send.
    await A.agent.delete(`/api/v1/reminders/${later.id}`).expect(204)
    expect(((await A.agent.get(`/api/v1/bookings/${b.id}/team`).expect(200)).body as { messages: Msg[] }).messages.find((m) => m.id === later.id)).toBeUndefined()
    await A.agent.post(`/api/v1/reminders/${now.id}/send`).expect(201)
    // A booking with no team: nothing to remind.
    const lone = await newBooking('Hema P')
    await A.agent.post(`/api/v1/bookings/${lone.id}/team/reminders`).send({ phone: '98400 33333', body: 'Hi', sendNow: true }).expect(404)
  })

  it('a deleted booking’s unsent ones are cancelled and can’t be sent', async () => {
    const b = await newBooking('Divya R')
    await assign(b.id, { captain, members: [] })
    const [msg] = await fromTemplate(b.id)
    await A.agent.delete(`/api/v1/bookings/${b.id}`).expect(204)
    await A.agent.post(`/api/v1/reminders/${msg.id}/send`).expect(409)
    expect((await prisma.reminder.findUniqueOrThrow({ where: { id: msg.id } })).status).toBe('CANCELLED')
  })
})
