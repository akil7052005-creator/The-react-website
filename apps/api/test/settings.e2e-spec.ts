import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

describe('Settings', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
  })
  afterAll(() => app.close())

  const newEvent = async (who: SignedUp, title: string) => {
    const client = (await who.agent.post('/api/v1/clients').send({ name: 'Priya', phone: '98400 11111', city: 'Chennai' }).expect(201)).body
    await who.agent.post('/api/v1/events').send({ clientId: client.id, title, type: 'WEDDING', date: isoDaysFromToday(5), venue: 'Hall', city: 'Chennai' }).expect(201)
  }
  const eventNotices = (studioId: string) => prisma.notification.count({ where: { studioId, type: 'EVENT_CREATED' } })

  it('notifications: every group is on by default; a group turned off is not shown, for that studio only', async () => {
    expect((await A.agent.get('/api/v1/settings/notifications').expect(200)).body).toEqual({ selections: true, payments: true, leads: true, events: true, greetings: true })

    await newEvent(A, 'First')
    expect(await eventNotices(A.studioId)).toBe(1)

    const saved = (await A.agent.put('/api/v1/settings/notifications').send({ selections: true, payments: true, leads: true, events: false }).expect(200)).body
    expect(saved.events).toBe(false)
    await newEvent(A, 'Second')
    expect(await eventNotices(A.studioId)).toBe(1) // muted

    await newEvent(B, 'Other studio')
    expect(await eventNotices(B.studioId)).toBe(1) // B unaffected
    expect((await B.agent.get('/api/v1/settings/notifications').expect(200)).body.events).toBe(true)

    await A.agent.put('/api/v1/settings/notifications').send({ events: 'no' }).expect(400)
  })

  it('reminders: a default send time can be set and cleared; other settings stay as they were', async () => {
    await A.agent.patch('/api/v1/reminders/settings').send({ selectionAutoReminderDays: 4 }).expect(200)
    const st = (await A.agent.patch('/api/v1/reminders/settings').send({ reminderDefaultTime: '10:30' }).expect(200)).body
    expect(st).toMatchObject({ reminderDefaultTime: '10:30', selectionAutoReminderDays: 4 })
    await A.agent.patch('/api/v1/reminders/settings').send({ reminderDefaultTime: '25:00' }).expect(400)
    expect((await A.agent.patch('/api/v1/reminders/settings').send({ reminderDefaultTime: null }).expect(200)).body.reminderDefaultTime).toBeNull()
    expect((await B.agent.get('/api/v1/reminders/status').expect(200)).body).toMatchObject({ reminderDefaultTime: null, selectionAutoReminderDays: null })
  })

  it('security: log out of all devices ends every login of the user', async () => {
    // A second login (another device).
    await B.agent.post('/api/v1/auth/logout').expect(200)
    const other = (await import('supertest')).default.agent(app.getHttpServer())
    await other.post('/api/v1/auth/login').send({ email: A.email, password: A.password }).expect(200)
    expect(await prisma.refreshToken.count({ where: { userId: A.userId, revokedAt: null } })).toBeGreaterThanOrEqual(2)

    const res = await A.agent.post('/api/v1/auth/logout-all').expect(200)
    expect(res.body.sessions).toBeGreaterThanOrEqual(2)
    expect(await prisma.refreshToken.count({ where: { userId: A.userId, revokedAt: null } })).toBe(0)
    await other.post('/api/v1/auth/refresh').expect(401) // the other device has to log in again
  })
})
