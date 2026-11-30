import './face-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// FACE_RECOGNITION_ENABLED off (the default): no Face Recognition address exists; /auth/me unchanged.

describe('Face Recognition switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await app?.close()
  })

  it('every Face Recognition address answers 404', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    const s = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    for (const path of ['/face-recognition/summary', '/face-recognition/events', '/face-recognition/candidates', `/face-recognition/${s.id}`]) await A.agent.get(`/api/v1${path}`).expect(404)
    await A.agent.post('/api/v1/face-recognition/events').send({ projectId: s.id }).expect(404)
    const pub = () => request(app.getHttpServer())
    await pub().get('/api/v1/public/face/AAAAAAAAAAAAAAAAAAAAAAAA').expect(404)
    await pub().get('/api/v1/public/face-gallery/AAAAAAAAAAAAAAAAAAAAAAAA').expect(404)
    const created = await createAdmin(prisma, { email: 'ops-face-off@wedmanage.test', name: 'Ops' })
    const admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
    await admin.get('/api/v1/admin/face-recognition/studios').expect(404)
    expect(await prisma.faceEvent.count()).toBe(0)
  })
})
