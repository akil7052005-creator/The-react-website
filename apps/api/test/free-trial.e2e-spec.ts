import './face-flag-on'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'
import { LAUNCH_OFFER_END, LAUNCH_OFFER_TERMS, putOnLaunchOffer } from './launch-offer'

// The Free plan: a flat 5-day trial from the sign-up day (the "free until 31 Dec 2026" offer is closed), with 1 customer
// event and 200 photos for that event, the same for Photo Selection and Face Recognition. Pro and VIP are not touched,
// and a studio that signed up under the closed offer keeps its terms.

const DAY = 86_400_000
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const solid = (r: number, g: number, b: number) => sharp({ create: { width: 640, height: 480, channels: 3, background: { r, g, b } } }).png().toBuffer()
const MIGRATION = readFileSync(join(__dirname, '../prisma/migrations/20261229090000_free_five_day_trial/migration.sql'), 'utf8')

describe('Free plan: 5-day trial, 1 event, 200 photos', () => {
  let app: INestApplication
  let prisma: PrismaClient
  const pub = () => request(app.getHttpServer())

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
  })
  afterAll(async () => {
    restoreFaceFlag()
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  const newEvent = (S: SignedUp, n: number) => S.agent.post('/api/v1/selections/details').send({ customerName: `Customer ${n}`, customerPhone: '98400 12345', eventName: `Event ${n}`, quota: 5 })
  const meter = async (S: SignedUp) => (await S.agent.get('/api/v1/me/usage').expect(200)).body
  const sign = (S: SignedUp, selectionId: string, n: number) =>
    S.agent.post('/api/v1/uploads/sign').send({
      selectionId,
      relativePath: `Album/IMG_${n}.JPG`,
      originalName: `IMG_${n}.JPG`,
      originalSize: 5_000_000,
      sha256: sha(`photo ${n} ${selectionId}`),
      format: 'webp',
      previewSize: 300_000,
      thumbSize: 30_000,
    })
  /** Puts `n` photos into an event straight in the database. */
  const fillPhotos = async (S: SignedUp, selectionId: string, n: number) => {
    const { eventId } = await prisma.selection.findUniqueOrThrow({ where: { id: selectionId }, select: { eventId: true } })
    await prisma.$executeRaw`
      WITH f AS (
        INSERT INTO files (id, studio_id, kind, storage_key, original_name, mime_type, size, checksum)
        SELECT gen_random_uuid(), ${S.studioId}::uuid, 'PHOTO'::"FileKind", 'test/fill/' || gen_random_uuid(), 'fill.jpg', 'image/jpeg', 1000, 'fill'
        FROM generate_series(1, ${n}::int)
        RETURNING id
      )
      INSERT INTO photos (id, studio_id, event_id, selection_id, file_id, original_name, original_size)
      SELECT gen_random_uuid(), ${S.studioId}::uuid, ${eventId}::uuid, ${selectionId}::uuid, f.id, 'fill.jpg', 1000 FROM f`
  }
  const summary = async (S: SignedUp) => (await S.agent.get('/api/v1/face-recognition/summary').expect(200)).body

  describe('a studio that signs up now', () => {
    let T: SignedUp
    let project: string
    beforeAll(async () => {
      T = await signup(app, { plan: 'trial' })
    })

    it('gets a 5-day trial counted from the moment it signed up, with no calendar date in it', async () => {
      const sub = await prisma.subscription.findUniqueOrThrow({ where: { studioId: T.studioId }, include: { events: true, plan: true } })
      expect(sub).toMatchObject({ isTrial: true, status: 'TRIAL', keptTerms: null })
      expect(sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()).toBe(5 * DAY)
      expect(sub.currentPeriodEnd.getTime()).not.toBe(LAUNCH_OFFER_END.getTime())
      expect(sub.plan.code).toBe('STARTER')
      expect(sub.events.map((e) => ({ type: e.type, note: e.note }))).toEqual([{ type: 'CREATED', note: 'Free · 5-day trial' }])
      const banner = (await T.agent.get('/api/v1/me/subscription').expect(200)).body
      expect(banner).toMatchObject({ planName: 'Free Subscription', status: 'TRIAL', isTrial: true, daysLeft: 5, endDate: sub.currentPeriodEnd.toISOString() })
    })

    it('the plan says so everywhere it is shown', async () => {
      const free = (await pub().get('/api/v1/plans').expect(200)).body.find((p: { code: string }) => p.code === 'STARTER')
      expect(free).toMatchObject({ name: 'Free Subscription', tagline: 'Free · 5-day trial', limits: { eventsTotal: 1, photosPerEvent: 200, trialDays: 5, uploadGbTotal: null } })
      expect(free.limits.launchOffer).toBeUndefined()
      expect(free.features).toEqual(expect.arrayContaining(['1 customer event', 'Up to 200 photos per event', 'Face Recognition (1 event, up to 200 photos)', 'QR & Setup']))
      expect(JSON.stringify(free)).not.toMatch(/Dec|December|until/)
    })

    it('Photo Selection: the 1st event is fine, the 2nd is refused (deleting the 1st does not give it back)', async () => {
      expect(await meter(T)).toMatchObject({ planCode: 'STARTER', isTrial: true, lifetime: true, period: null, events: { used: 0, limit: 1 }, photosPerEvent: 200, uploads: { limitBytes: null } })
      project = (await newEvent(T, 1).expect(201)).body.id
      expect((await meter(T)).events).toMatchObject({ used: 1, limit: 1 })
      const res = await newEvent(T, 2).expect(402)
      expect(res.body.error).toMatchObject({ code: 'PLAN_LIMIT', message: 'Your Free Subscription includes 1 customer event. Upgrade to add more.' })
      expect(res.body.error.details).toMatchObject({ resource: 'events', limit: 1, used: 1, plan: 'STARTER', period: null })
      // The count starts when the trial starts, and runs to the day it ends.
      const m = await meter(T)
      expect(m.resetsOn).toBe((await prisma.subscription.findUniqueOrThrow({ where: { studioId: T.studioId } })).currentPeriodEnd.toISOString())
    })

    it('Photo Selection: the 200th photo is fine, the 201st is refused', async () => {
      await fillPhotos(T, project, 199)
      await sign(T, project, 1).expect(200)
      await fillPhotos(T, project, 1)
      const over = await sign(T, project, 2).expect(402)
      expect(over.body.error.details).toMatchObject({ resource: 'photos', limit: 200, used: 200, plan: 'STARTER' })
      expect(over.body.error.message).toBe('This event has 200 photos: Free Subscription allows 200 per event. Upgrade for more photos per event.')
    })

    it('Face Recognition: open to the live trial, on that same 1 event and its 200 photos', async () => {
      expect(await summary(T)).toMatchObject({ available: true, canEnable: true, unavailableReason: null })
      const dto = (await T.agent.post('/api/v1/face-recognition/events').send({ projectId: project }).expect(201)).body
      await T.agent.put(`/api/v1/face-recognition/${project}`).send({ ...dto.setup, enabled: true }).expect(200)
      // A guest registers by QR; the page is open.
      expect((await pub().get(`/api/v1/public/face/${dto.code}`).expect(200)).body.state).toBe('open')
      await pub()
        .post(`/api/v1/public/face/${dto.code}/register`)
        .field('deviceId', 'device-cccccccccccccccc')
        .field('consent', 'true')
        .field('name', 'Trial Guest')
        .field('phone', '98400 22222')
        .attach('selfie', await solid(120, 40, 40), 'selfie.jpg')
        .expect(201)
      // The event is the studio's only one (a second event is refused, so there is no second event to set Face Recognition up
      // on), and Face Recognition reads the same photos: the 200 cap holds there too.
      await newEvent(T, 3).expect(402)
      const over = await sign(T, project, 3).expect(402)
      expect(over.body.error.details).toMatchObject({ resource: 'photos', limit: 200 })
    })

    it('when the 5 days are over, Face Recognition and new events and uploads stop (nothing is deleted)', async () => {
      const code = (await prisma.faceEvent.findFirstOrThrow({ where: { studioId: T.studioId } })).code
      await prisma.subscription.update({ where: { studioId: T.studioId }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } })
      expect(await summary(T)).toMatchObject({ available: false, canEnable: false, unavailableReason: 'NOT_VIP' })
      await T.agent.get('/api/v1/face-recognition/events').expect(403)
      expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.state).toBe('inactive')
      const blocked = await newEvent(T, 4).expect(402)
      expect(blocked.body.error.code).toBe('SUBSCRIPTION_READ_ONLY')
      expect(await prisma.faceGuest.count({ where: { event: { studioId: T.studioId } } })).toBe(1)
      expect(await prisma.faceEvent.count({ where: { studioId: T.studioId } })).toBe(1)
    })

    it('a cancelled trial has no Face Recognition either', async () => {
      const C = await signup(app, { plan: 'trial' })
      expect(await summary(C)).toMatchObject({ available: true })
      await prisma.subscription.update({ where: { studioId: C.studioId }, data: { status: 'CANCELLED' } })
      expect(await summary(C)).toMatchObject({ available: false, unavailableReason: 'NOT_VIP' })
    })
  })

  describe('Pro and VIP are untouched', () => {
    it('Pro still has no Face Recognition at all; VIP still has it', async () => {
      const P = await signup(app, { plan: 'PRO' })
      expect(await summary(P)).toMatchObject({ available: false, canEnable: false, unavailableReason: 'NOT_VIP' })
      const V = await signup(app, { plan: 'ALL_ACCESS' })
      expect(await summary(V)).toMatchObject({ available: true, canEnable: true })
    })

    it('their plans keep their own limits (nothing from the Free plan leaks in)', async () => {
      const plans = (await pub().get('/api/v1/plans').expect(200)).body as { code: string; limits: Record<string, unknown> }[]
      const pro = plans.find((p) => p.code === 'PRO')!
      const vip = plans.find((p) => p.code === 'ALL_ACCESS')!
      expect(pro.limits).toMatchObject({ eventsTotal: null, photosPerEvent: null })
      expect(vip.limits).toMatchObject({ eventsTotal: null, photosPerEvent: null })
      const P = await signup(app, { plan: 'PRO' })
      expect(await meter(P)).toMatchObject({ isTrial: false, lifetime: false, events: { limit: null }, photosPerEvent: null })
    })
  })

  describe('a studio that signed up under the closed 31 Dec offer keeps its terms', () => {
    it('keeps its 5 events, 3,500 photos and its 31 Dec end date, and has no Face Recognition (it never had it)', async () => {
      const L = await signup(app, { plan: 'trial' })
      await putOnLaunchOffer(prisma, L.studioId)
      const sub = await prisma.subscription.findUniqueOrThrow({ where: { studioId: L.studioId } })
      expect(sub.currentPeriodEnd.getTime()).toBe(LAUNCH_OFFER_END.getTime())
      expect(await meter(L)).toMatchObject({ planName: 'Free Subscription', isTrial: true, events: { used: 0, limit: 5 }, photosPerEvent: 3500 })
      for (let i = 1; i <= 5; i++) await newEvent(L, i).expect(201)
      await newEvent(L, 6).expect(402)
      const banner = (await L.agent.get('/api/v1/me/subscription').expect(200)).body
      expect(banner).toMatchObject({ status: 'TRIAL', endDate: '2026-12-31T18:29:59.000Z' })
      expect(await summary(L)).toMatchObject({ available: false, unavailableReason: 'NOT_VIP' })
    })

    it('shows the plan as it was when it signed up, and upgrading to Pro gives it Pro, not the old terms', async () => {
      const L = await signup(app, { plan: 'trial' })
      await putOnLaunchOffer(prisma, L.studioId)
      const mine = (await L.agent.get('/api/v1/subscription').expect(200)).body.subscription
      expect(mine.plan).toMatchObject({ tagline: LAUNCH_OFFER_TERMS.tagline, limits: { eventsTotal: 5, photosPerEvent: 3500 } })
      await L.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'MONTHLY' }).expect(200)
      expect((await prisma.subscription.findUniqueOrThrow({ where: { studioId: L.studioId } })).keptTerms).toBeNull()
      expect(await meter(L)).toMatchObject({ isTrial: false, events: { limit: null } })
    })

    it('the migration gives every studio that holds the Free plan its old terms, as they were, and switches the plan', async () => {
      const snapshot = MIGRATION.match(/UPDATE "subscriptions" s[\s\S]*?;/)![0]
      const plan = MIGRATION.match(/UPDATE "plans" SET[\s\S]*?;/)![0]
      // The plan row and the subscriptions as they were before it (an admin had also edited the plan: albums 3).
      const before = { ...LAUNCH_OFFER_TERMS.limits, albums: 3 } as Record<string, unknown>
      delete before.launchOffer
      await prisma.plan.update({ where: { code: 'STARTER' }, data: { tagline: LAUNCH_OFFER_TERMS.tagline, limits: before as never, features: LAUNCH_OFFER_TERMS.features } })
      const free = await signup(app, { plan: 'trial' })
      const pro = await signup(app, { plan: 'PRO' })
      await prisma.$executeRawUnsafe(snapshot)
      await prisma.$executeRawUnsafe(plan)

      const kept = (await prisma.subscription.findUniqueOrThrow({ where: { studioId: free.studioId } })).keptTerms as { tagline: string; limits: Record<string, unknown>; features: string[] }
      expect(kept.tagline).toBe('Free Subscription Up to December 31')
      expect(kept.limits).toMatchObject({ eventsTotal: 5, photosPerEvent: 3500, uploadGbTotal: 500, trialDays: 14, albums: 3, launchOffer: true })
      expect(kept.features).toEqual(LAUNCH_OFFER_TERMS.features)
      expect((await prisma.subscription.findUniqueOrThrow({ where: { studioId: pro.studioId } })).keptTerms).toBeNull()

      const now = await prisma.plan.findUniqueOrThrow({ where: { code: 'STARTER' } })
      expect(now.tagline).toBe('Free · 5-day trial')
      expect(now.limits).toMatchObject({ eventsTotal: 1, photosPerEvent: 200, trialDays: 5, uploadGbTotal: null, albums: 3 }) // the admin's other edits stay
      expect((await prisma.plan.findUniqueOrThrow({ where: { code: 'PRO' } })).limits).toMatchObject({ eventsTotal: null })
      // And the studio that held the plan keeps counting like before.
      expect(await meter(free)).toMatchObject({ events: { limit: 5 }, photosPerEvent: 3500 })
    })
  })
})
