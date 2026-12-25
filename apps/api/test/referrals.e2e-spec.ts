import './referrals-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { SubscriptionsService } from '../src/billing/subscriptions.service'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'
import { restoreReferralsFlag } from './referrals-flag'

// Refer & Earn with REFERRALS_ENABLED on (referrals-off.e2e-spec.ts checks it off, which is the default).

describe('Refer & Earn switched on', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreReferralsFlag()
    await app?.close()
  })

  it('tells the page it is on', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.referrals).toBe(true)
  })

  it('rejects an unknown referral code and records a known one', async () => {
    const bad = await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({ studioName: 'Ref Studio', ownerName: 'Ref Owner', email: 'ref1@example.com', phone: '9876543210', password: 'Secret123', referralCode: 'NOPE1234' })
      .expect(400)
    expect(bad.body.error.fields.referralCode).toBeDefined()

    const referrer = await signup(app)
    const code = (await prisma.studio.findUniqueOrThrow({ where: { id: referrer.studioId } })).referralCode
    const referred = await signup(app, { referralCode: code.toLowerCase() })
    const referral = await prisma.referral.findUniqueOrThrow({ where: { referredStudioId: referred.studioId } })
    expect(referral).toMatchObject({ referrerStudioId: referrer.studioId, status: 'PENDING', rewardAmount: 150000 })
  })

  it('shows the referral code, link, share text and referred studios', async () => {
    const code = (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).referralCode
    await signup(app, { referralCode: code })
    const res = await A.agent.get('/api/v1/referrals').expect(200)
    expect(res.body).toMatchObject({ code, walletBalancePaise: 0, totalEarnedPaise: 0 })
    expect(res.body.link).toMatch(new RegExp(`/signup\\?ref=${code}$`))
    expect(res.body.shareText).toContain(code)
    expect(res.body.referrals).toHaveLength(1)
    expect(res.body.referrals[0].status).toBe('PENDING')
  })

  describe('referral reward', () => {
    it('pays ₹1,500 to both studios on the first upgrade, exactly once', async () => {
      const referrer = await signup(app, { plan: 'trial' })
      const code = (await prisma.studio.findUniqueOrThrow({ where: { id: referrer.studioId } })).referralCode
      const friend = await signup(app, { referralCode: code, plan: 'trial' })

      await friend.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'MONTHLY' }).expect(200)
      await friend.agent.post('/api/v1/subscription/change').send({ planCode: 'ALL_ACCESS', cycle: 'MONTHLY' }).expect(200)
      // Calling the reward again directly is a no-op too.
      const subs = app.get(SubscriptionsService)
      await prisma.$transaction((tx) => subs.rewardReferral(tx, friend.studioId))

      const [r, f] = await Promise.all([
        prisma.studio.findUniqueOrThrow({ where: { id: referrer.studioId } }),
        prisma.studio.findUniqueOrThrow({ where: { id: friend.studioId } }),
      ])
      expect(r.walletBalance).toBe(150_000)
      expect(f.walletBalance).toBe(150_000)
      expect(await prisma.walletTxn.count({ where: { studioId: referrer.studioId } })).toBe(1)
      const referral = await prisma.referral.findUniqueOrThrow({ where: { referredStudioId: friend.studioId } })
      expect(referral.status).toBe('REWARDED')
    })

    it('does not reward studios that were not referred', async () => {
      const C = await signup(app, { plan: 'trial' })
      await C.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'MONTHLY' }).expect(200)
      expect((await prisma.studio.findUniqueOrThrow({ where: { id: C.studioId } })).walletBalance).toBe(0)
    })
  })
})
