import './referrals-flag-off'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { SubscriptionsService } from '../src/billing/subscriptions.service'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'
import { restoreReferralsFlag } from './referrals-flag'

// REFERRALS_ENABLED off (the default, and how production runs since 25 Dec 2026): Refer & Earn does not exist for anyone.

describe('Refer & Earn switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app, { plan: 'trial' })
  })
  afterAll(async () => {
    restoreReferralsFlag()
    await app?.close()
  })

  it('/auth/me is unchanged and the Refer & Earn address answers 404', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toEqual({ faceRecognition: false })
    await A.agent.get('/api/v1/referrals').expect(404)
  })

  it('a referral code from an old link is ignored: signup works, no referral is recorded, not even an unknown code is refused', async () => {
    const code = (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).referralCode
    const friend = await signup(app, { referralCode: code, plan: 'trial' })
    expect(await prisma.referral.count()).toBe(0)
    expect(await prisma.notification.count({ where: { type: 'REFERRAL_REWARD' } })).toBe(0)
    await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ studioName: 'Ref Studio', ownerName: 'Ref Owner', email: 'ref-off@example.com', phone: '9876543210', password: 'Secret123', referralCode: 'NOPE1234' })
      .expect(201)
    // Their first paid plan pays nothing to either studio.
    await friend.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'MONTHLY' }).expect(200)
    expect((await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).walletBalance).toBe(0)
    expect((await prisma.studio.findUniqueOrThrow({ where: { id: friend.studioId } })).walletBalance).toBe(0)
    expect(await prisma.walletTxn.count()).toBe(0)
  })

  it('a referral recorded earlier stays pending and is not paid while it is off', async () => {
    const referrer = await signup(app, { plan: 'trial' })
    const friend = await signup(app, { plan: 'trial' })
    await prisma.referral.create({ data: { referrerStudioId: referrer.studioId, referredStudioId: friend.studioId, rewardAmount: 150_000 } })
    await friend.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'MONTHLY' }).expect(200)
    await prisma.$transaction((tx) => app.get(SubscriptionsService).rewardReferral(tx, friend.studioId))
    expect((await prisma.referral.findUniqueOrThrow({ where: { referredStudioId: friend.studioId } })).status).toBe('PENDING')
    expect((await prisma.studio.findUniqueOrThrow({ where: { id: referrer.studioId } })).walletBalance).toBe(0)
  })
})
