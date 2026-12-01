import './team-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// ASSIGN_TEAM_ENABLED off (the default): no new address exists and /auth/me is unchanged.

describe('Assign team switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreTeamFlag()
    await app?.close()
  })

  it('every new address answers 404', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Priya', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 1000, advance: 0 }).expect(201)).body
    await A.agent.get(`/api/v1/bookings/${b.id}/team`).expect(404)
    await A.agent.post(`/api/v1/bookings/${b.id}/team`).send({ captain: { name: 'K', phone: '98400 22222' }, members: [] }).expect(404)
    await A.agent.put(`/api/v1/bookings/${b.id}/team`).send({ captain: { name: 'K', phone: '98400 22222' }, members: [] }).expect(404)
    await A.agent.get('/api/v1/team-categories').expect(404)
    await A.agent.post('/api/v1/team-categories').send({ name: 'Drone' }).expect(404)
    await A.agent.get(`/api/v1/team/assignments?ids=${b.id}`).expect(404)
    await A.agent.get('/api/v1/team/templates').expect(404)
    expect(await prisma.teamCategory.count()).toBe(0)
    // The booking itself works as before.
    expect((await A.agent.get(`/api/v1/bookings/${b.id}`).expect(200)).body.customerName).toBe('Priya')
  })
})
