import './face-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Face Recognition on, FACE_PEOPLE_ENABLED off (the default): no People address; /auth/me unchanged.

describe('Face Recognition with the People page off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    delete process.env.FACE_PEOPLE_ENABLED
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await app?.close()
  })

  it('answers 404 for every People address', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false, faceRecognitionLive: true })
    const s = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    await A.agent.post('/api/v1/face-recognition/events').send({ projectId: s.id }).expect(201)
    const base = `/api/v1/face-recognition/${s.id}/people`
    await A.agent.get(base).expect(404)
    await A.agent.post(`${base}/link`).expect(404)
    await A.agent.post(`${base}/photo`).send({ photoId: s.id, aspect: 1, faces: [] }).expect(404)
  })
})
