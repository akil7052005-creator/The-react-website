import './quotations-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { restoreQuotationsFlag } from './quotations-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// QUOTATIONS_ENABLED off (the default): no new address exists, /auth/me and bookings are unchanged.

describe('Quotations switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreQuotationsFlag()
    await app?.close()
  })

  it('every new address answers 404; Add booking works as before', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    await A.agent.get('/api/v1/quotations').expect(404)
    await A.agent.get('/api/v1/quotations/defaults').expect(404)
    await A.agent.post('/api/v1/quotations').send({ title: 'X', services: [{ label: 'A' }], price: 1000 }).expect(404)
    await A.agent.get('/api/v1/quotation-responses').expect(404)
    await A.agent.get('/api/v1/quotation-responses/search?q=divya').expect(404)
    await request(app.getHttpServer()).get('/api/v1/public/q/AAAAAAAAAAAAAAAAAAAAAAAA').expect(404)
    await request(app.getHttpServer()).post('/api/v1/public/q/AAAAAAAAAAAAAAAAAAAAAAAA/responses').send({}).expect(404)
    expect(await prisma.quotation.count()).toBe(0)
    const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Priya', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 1000, advance: 0 }).expect(201)).body
    expect((await A.agent.get(`/api/v1/bookings/${b.id}`).expect(200)).body.customerName).toBe('Priya')
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).quotationResponseId).toBeNull()
  })
})
