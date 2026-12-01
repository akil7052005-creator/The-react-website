import './cq-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { restoreCqFlag } from './cq-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// CUSTOMER_QUOTATIONS_ENABLED off (the default): no new address exists and /auth/me is unchanged.

describe('Customer quotations switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreCqFlag()
    await app?.close()
  })

  it('every new address answers 404', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    await A.agent.get('/api/v1/customer-quotations').expect(404)
    await A.agent.get('/api/v1/customer-quotations/defaults').expect(404)
    await A.agent.get('/api/v1/customer-quotations/branding').expect(404)
    await A.agent.put('/api/v1/customer-quotations/branding').send({}).expect(404)
    await A.agent.post('/api/v1/customer-quotations').send({}).expect(404)
    await A.agent.post('/api/v1/customer-quotations/preview').send({}).expect(404)
    await request(app.getHttpServer()).get('/api/v1/public/cq-files/abc.def').expect(404)
    expect(await prisma.customerQuotation.count()).toBe(0)
  })
})
