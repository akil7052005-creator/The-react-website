import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { toIstParts } from '@weddyzone/shared'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { FestivalGreetingsService } from '../src/festivals/festival-greetings.service'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

const MIN = 60_000

describe('Festival greetings (admin → every studio’s bell)', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let admin: ReturnType<typeof request.agent>
  let service: FestivalGreetingsService
  let A: SignedUp
  let B: SignedUp
  let C: SignedUp
  const later = (minutes: number) => toIstParts(new Date(Date.now() + minutes * MIN))
  const greetings = (studioId: string) => prisma.notification.findMany({ where: { studioId, type: 'FESTIVAL_GREETING' } })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    service = app.get(FestivalGreetingsService)
    A = await signup(app)
    B = await signup(app)
    C = await signup(app)
    const created = await createAdmin(prisma, { email: 'ops@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
  })
  afterAll(() => app.close())

  it('only the platform admin can manage greetings', async () => {
    await A.agent.get('/api/v1/admin/festival-greetings').expect(403)
    await A.agent.post('/api/v1/admin/festival-greetings').send({ title: 'x', message: 'y', sendNow: true }).expect(403)
    await request(app.getHttpServer()).get('/api/v1/admin/festival-greetings').expect(401)
  })

  it('a scheduled greeting reaches every studio’s bell once, at its time; a studio that turned greetings off gets none', async () => {
    await C.agent.put('/api/v1/settings/notifications').send({ selections: true, payments: true, leads: true, events: true, greetings: false }).expect(200)
    const list0 = (await admin.get('/api/v1/admin/festival-greetings').expect(200)).body
    expect(list0.studioCount).toBe(2)

    const g = (await admin.post('/api/v1/admin/festival-greetings').send({ title: 'Happy Diwali!', message: 'Wishing you a bright Diwali.', icon: 'stars', ...later(30) }).expect(201)).body
    expect(g).toMatchObject({ status: 'SCHEDULED', recipientCount: null })

    expect((await service.run(new Date())).sent).toBe(0) // not yet
    expect(await greetings(A.studioId)).toHaveLength(0)

    const at = new Date(Date.now() + 31 * MIN)
    const [r1, r2] = await Promise.all([service.run(at), service.run(at)]) // two servers at once
    expect(r1.sent + r2.sent).toBe(1)
    await service.run(new Date(Date.now() + 60 * MIN))

    const a = await greetings(A.studioId)
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({ title: 'Happy Diwali!', body: 'Wishing you a bright Diwali.', icon: 'stars', readAt: null })
    expect(await greetings(B.studioId)).toHaveLength(1)
    expect(await greetings(C.studioId)).toHaveLength(0)

    // In the studio's bell (the normal notifications list), unread.
    const bell = (await A.agent.get('/api/v1/notifications').expect(200)).body
    expect(bell.data.some((n: { title: string }) => n.title === 'Happy Diwali!')).toBe(true)

    const sent = (await admin.get('/api/v1/admin/festival-greetings').expect(200)).body.data.find((x: { id: string }) => x.id === g.id)
    expect(sent).toMatchObject({ status: 'SENT', recipientCount: 2 })
    // Sent: can't be edited or cancelled.
    await admin.put(`/api/v1/admin/festival-greetings/${g.id}`).send({ title: 'x', message: 'y', sendNow: true }).expect(409)
    await admin.delete(`/api/v1/admin/festival-greetings/${g.id}`).expect(409)
  })

  it('send now, edit and cancel while scheduled, and validation', async () => {
    const now = (await admin.post('/api/v1/admin/festival-greetings').send({ title: 'Happy Pongal!', message: 'Happy Pongal!', icon: 'brightness-high', sendNow: true }).expect(201)).body
    expect(now).toMatchObject({ status: 'SENT', recipientCount: 2 })
    expect((await greetings(B.studioId)).map((n) => n.title)).toContain('Happy Pongal!')

    const g = (await admin.post('/api/v1/admin/festival-greetings').send({ title: 'Merry Xmas', message: 'Hi', ...later(60) }).expect(201)).body
    const edited = (await admin.put(`/api/v1/admin/festival-greetings/${g.id}`).send({ title: 'Merry Christmas!', message: 'Season’s greetings', icon: 'tree', ...later(90) }).expect(200)).body
    expect(edited).toMatchObject({ title: 'Merry Christmas!', icon: 'tree', status: 'SCHEDULED' })
    await admin.delete(`/api/v1/admin/festival-greetings/${g.id}`).expect(204)
    await service.run(new Date(Date.now() + 120 * MIN))
    expect((await greetings(A.studioId)).map((n) => n.title)).not.toContain('Merry Christmas!')
    expect((await admin.get('/api/v1/admin/festival-greetings').expect(200)).body.data.some((x: { id: string }) => x.id === g.id)).toBe(false)

    const past = toIstParts(new Date(Date.now() - 5 * MIN))
    expect((await admin.post('/api/v1/admin/festival-greetings').send({ title: 'x', message: 'y', ...past }).expect(400)).body.error.fields.time).toBe('Pick a time later than now')
    await admin.post('/api/v1/admin/festival-greetings').send({ title: '', message: 'y', sendNow: true }).expect(400)
    await admin.post('/api/v1/admin/festival-greetings').send({ title: 'x', message: 'y' }).expect(400) // no date/time
    await admin.post('/api/v1/admin/festival-greetings').send({ title: 'x', message: 'y', icon: 'bomb', sendNow: true }).expect(400)
    expect(await prisma.adminAuditLog.count({ where: { action: { startsWith: 'festival.' } } })).toBeGreaterThanOrEqual(4)
  })
})
