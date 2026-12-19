import './reviews-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { restoreReviewsFlag } from './reviews-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// REVIEWS_ENABLED off (the default): no Reviews address exists and /auth/me says so.

describe('Reviews switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreReviewsFlag()
    await app?.close()
  })

  it('every Reviews address answers 404', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false }) // unchanged
    const s = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const pub = () => request(app.getHttpServer())
    const token = (await pub().post('/api/v1/public/selection/verify').send({ code: s.code }).expect(200)).body.token
    // The pages' own reads say "nothing to show" (no 404 in the browser console); everything else is 404.
    expect((await pub().get(`/api/v1/public/selection/${s.id}/review`).set('X-Client-Token', token).expect(200)).body.show).toBe(false)
    await pub().get(`/api/v1/public/selection/${s.id}/review`).expect(403) // still needs the customer's token
    await pub().post(`/api/v1/public/selection/${s.id}/review/dismiss`).set('X-Client-Token', token).expect(404)
    await pub().post(`/api/v1/public/selection/${s.id}/review`).set('X-Client-Token', token).send({ rating: 5 }).expect(404)
    for (const path of ['/reviews', '/reviews/summary', '/reviews/projects', '/reviews/app-prompt', '/reviews/settings']) await A.agent.get(`/api/v1${path}`).expect(404)
    await A.agent.post('/api/v1/reviews/app').send({ rating: 5 }).expect(404)
    expect((await pub().get('/api/v1/public/app-reviews').expect(200)).body).toEqual({ on: false, average: null, total: 0, reviews: [] })
    const { slug } = await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })
    expect((await pub().get(`/api/v1/public/sites/${slug}/reviews`).expect(200)).body).toEqual([])
    const created = await createAdmin(prisma, { email: 'ops-reviews-off@wedmanage.test', name: 'Ops' })
    const admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
    await admin.get('/api/v1/admin/app-reviews').expect(404)
    await admin.get('/api/v1/admin/app-reviews/couples').expect(404)
    expect(await prisma.customerReview.count()).toBe(0)
  })
})
