import { createHash } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { addDays } from '@weddyzone/shared'
import request from 'supertest'
import { createTestApp, isoDaysFromToday, pngBuffer, putOnPlan, resetDb, signup, type SignedUp } from './helpers'
import { LAUNCH_OFFER_END, putOnLaunchOffer } from './launch-offer'

// Update 2: Trial / Pro / VIP. Limits are enforced on the server (event creation, upload sign and
// complete), shown in the meter, and whichever is reached first applies. Favourites are VIP only.

const GB = 1024 ** 3
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

describe('Plans: Trial, Pro, VIP', () => {
  let app: INestApplication
  let prisma: PrismaClient
  const http = () => request(app.getHttpServer())

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
  })
  afterAll(async () => {
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  const newEvent = (S: SignedUp, n: number) => S.agent.post('/api/v1/selections/details').send({ customerName: `Customer ${n}`, customerPhone: '98400 12345', eventName: `Event ${n}`, quota: 5 })
  const meter = async (S: SignedUp) => (await S.agent.get('/api/v1/me/usage').expect(200)).body
  /** Signs one preview upload (no bytes needed to test the limits). */
  const sign = (S: SignedUp, selectionId: string, n: number, originalSize = 5_000_000) =>
    S.agent.post('/api/v1/uploads/sign').send({
      selectionId,
      relativePath: `Album/IMG_${n}.JPG`,
      originalName: `IMG_${n}.JPG`,
      originalSize,
      sha256: sha(`photo ${n} ${selectionId}`),
      format: 'webp',
      previewSize: 300_000,
      thumbSize: 30_000,
    })
  /** Puts `n` photos into an event straight in the database (uploading thousands would take minutes). */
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
  /** `limit - 1` photos in: the last allowed one signs, then one more is refused with a clear message. */
  const expectPhotoLimit = async (S: SignedUp, selectionId: string, limit: number, plan: string) => {
    await fillPhotos(S, selectionId, limit - 1)
    await sign(S, selectionId, 1).expect(200)
    await fillPhotos(S, selectionId, 1)
    const over = await sign(S, selectionId, 2).expect(402)
    expect(over.body.error.details).toMatchObject({ resource: 'photos', limit, used: limit })
    expect(over.body.error.message).toBe(`This event has ${limit.toLocaleString('en-IN')} photos: ${plan} allows ${limit.toLocaleString('en-IN')} per event. Upgrade for more photos per event.`)
  }

  // The Free plan is now a flat 5-day trial of 1 event and 200 photos (free-trial.e2e-spec.ts). A studio that signed up under
  // the closed "free until 31 Dec 2026" offer keeps its terms: 5 events, 500 GB and 3,500 photos, ending 31 Dec 2026.
  describe('Trial (a studio on the closed 31 Dec offer keeps its terms)', () => {
    let T: SignedUp
    beforeAll(async () => {
      T = await signup(app, { plan: 'trial' })
      await putOnLaunchOffer(prisma, T.studioId)
    })

    it('is free until 31 Dec 2026 (23:59:59 IST) as promised', async () => {
      const sub = await prisma.subscription.findUniqueOrThrow({ where: { studioId: T.studioId } })
      expect(sub.currentPeriodEnd.toISOString()).toBe('2026-12-31T18:29:59.000Z')
      expect(sub.currentPeriodEnd.getTime()).toBe(LAUNCH_OFFER_END.getTime())
      // The dashboard banner's deadline.
      expect((await T.agent.get('/api/v1/me/subscription').expect(200)).body.endDate).toBe('2026-12-31T18:29:59.000Z')
    })

    // The trial's periods (November, December) and their exact messages are tested with a fixed
    // clock in trial-periods.e2e-spec.ts; these run on today's date.
    it('allows 5 customer events in the trial period, then asks to upgrade', async () => {
      expect(await meter(T)).toMatchObject({ planCode: 'STARTER', planName: 'Free Subscription', isTrial: true, lifetime: true, events: { used: 0, limit: 5 }, photosPerEvent: 3500, favourites: false, addon: null })
      for (let i = 1; i <= 5; i++) await newEvent(T, i).expect(201)
      const res = await newEvent(T, 6).expect(402)
      expect(res.body.error.code).toBe('PLAN_LIMIT')
      expect(res.body.error.message).toMatch(/^You've used your 5 trial events for |^Your Free Subscription includes 5 customer events\./)
      expect(res.body.error.details).toMatchObject({ resource: 'events', limit: 5, used: 5, plan: 'STARTER', addon: null })
      // Deleting an event doesn't give it back: events are counted when created.
      const list = (await T.agent.get('/api/v1/selections').expect(200)).body.data
      await T.agent.delete(`/api/v1/selections/${list[0].id}`).expect(200)
      await newEvent(T, 7).expect(402)
    })

    it('galleries stay open at most 7 days', async () => {
      const [sel] = (await T.agent.get('/api/v1/selections').expect(200)).body.data
      const settings = (await T.agent.get(`/api/v1/selections/${sel.id}/settings`).expect(200)).body
      expect(settings.galleryExpiresOn).toBe(isoDaysFromToday(7))
      expect(settings.addons).toMatchObject({ favourites: false, galleryDaysMax: 7 })
      await T.agent.patch(`/api/v1/selections/${sel.id}/settings`).send({ galleryExpiry: 30 }).expect(400)
      await T.agent.patch(`/api/v1/selections/${sel.id}/settings`).send({ galleryExpiry: null }).expect(400)
      await T.agent.patch(`/api/v1/selections/${sel.id}/settings`).send({ galleryExpiry: 7 }).expect(200)
    })

    it('500 GB of uploads in the trial period (the same as Pro a month)', async () => {
      const [sel] = (await T.agent.get('/api/v1/selections').expect(200)).body.data
      expect((await meter(T)).uploads.limitBytes).toBe(500 * GB)
      await sign(T, sel.id, 1, 499 * GB).expect(200)
      // A 501 GB original is more than the period allows.
      const big = await sign(T, sel.id, 2, 501 * GB).expect(402)
      expect(big.body.error.details).toMatchObject({ resource: 'uploads', limit: 500, used: 0 })
      expect(big.body.error.message).toMatch(/0 GB of your 500 GB for |includes about 500 GB of uploads/)
    })

    it('3,500 photos per event: the 3,500th is fine, the 3,501st is refused', async () => {
      const [sel] = (await T.agent.get('/api/v1/selections').expect(200)).body.data
      await expectPhotoLimit(T, sel.id, 3500, 'Free Subscription')
    })

    it('one photo through the real upload still works on Trial', async () => {
      const sel = (await T.agent.get('/api/v1/selections').expect(200)).body.data[1]
      const one = (await sign(T, sel.id, 9).expect(200)).body
      await http().put(one.preview.url).set('Content-Type', 'image/webp').send(Buffer.alloc(300_000)).expect(200)
      await http().put(one.thumb.url).set('Content-Type', 'image/webp').send(Buffer.alloc(30_000)).expect(200)
      await T.agent
        .post('/api/v1/uploads/complete')
        .send({ selectionId: sel.id, photoId: one.photoId, relativePath: 'Album/IMG_9.JPG', originalName: 'IMG_9.JPG', originalSize: 5_000_000, sha256: sha(`photo 9 ${sel.id}`), format: 'webp', previewSize: 300_000, thumbSize: 30_000 })
        .expect(200)
    })
  })

  describe('Pro', () => {
    let P: SignedUp
    beforeAll(async () => {
      P = await signup(app, { plan: 'PRO' })
    })

    it('unlimited events a month and unlimited photos per event and per upload', async () => {
      const U = await signup(app, { plan: 'PRO' })
      for (let i = 1; i <= 12; i++) await newEvent(U, i).expect(201)
      const m = await meter(U)
      expect(m).toMatchObject({ planName: 'Pro', events: { used: 12, limit: null }, photosPerEvent: null, warn: false, addon: null })
      // There is nothing to add to an unlimited plan.
      await U.agent.post('/api/v1/subscription/addon-events').expect(400)
      const sel = (await newEvent(U, 13).expect(201)).body
      await fillPhotos(U, sel.id, 12_000)
      await sign(U, sel.id, 1).expect(200)
      expect((await U.agent.get('/api/v1/me/upload-limits').expect(200)).body).toMatchObject({ planCode: 'PRO', maxFilesPerUpload: null, maxPhotoMb: 100, uploadConcurrency: 4 })
    })

    it('no monthly upload quota: past the old 500 GB is fine, and the meter shows no cap', async () => {
      const U = await signup(app, { plan: 'PRO' })
      const sel = (await newEvent(U, 1).expect(201)).body
      const m = await meter(U)
      expect(m.uploads.limitBytes).toBeNull()
      expect(m.warn).toBe(false)
      await sign(U, sel.id, 1, 499 * GB).expect(200)
      await sign(U, sel.id, 2, 501 * GB).expect(200)
    })
  })

  // The event and photo limits and the "+N events" add-on still work for a plan that sets them (an
  // admin can, and so does a monthly upload quota): Pro is put on its old numbers for these.
  describe('a monthly plan with limits', () => {
    let P: SignedUp
    let seeded: object
    beforeAll(async () => {
      const pro = await prisma.plan.findUniqueOrThrow({ where: { code: 'PRO' } })
      seeded = pro.limits as object
      await prisma.plan.update({ where: { code: 'PRO' }, data: { limits: { ...seeded, eventsPerMonth: 10, photosPerEvent: 3500, addonEvents: 5, uploadGbPerMonth: 500 } } })
      P = await signup(app, { plan: 'PRO' })
    })
    afterAll(async () => {
      await prisma.plan.update({ where: { code: 'PRO' }, data: { limits: seeded } })
    })

    it('10 new events a month, a warning at 8, then "Upgrade" or "Buy +5 events"', async () => {
      for (let i = 1; i <= 8; i++) await newEvent(P, i).expect(201)
      const m = await meter(P)
      expect(m).toMatchObject({ planName: 'Pro', lifetime: false, events: { used: 8, limit: 10, addon: 0 }, warn: true, addon: { events: 5, pricePaise: 49_900 }, favourites: false })
      expect(m.uploads.limitBytes).toBe(500 * GB)
      expect(new Date(m.resetsOn).getTime() - new Date(m.windowStart).getTime()).toBe(30 * 86_400_000)
      await newEvent(P, 9).expect(201)
      await newEvent(P, 10).expect(201)
      const res = await newEvent(P, 11).expect(402)
      expect(res.body.error.message).toMatch(/^You've used all 10 events this month on Pro\. Upgrade or buy \+5 events to add more\. Resets on /)
      expect(res.body.error.details).toMatchObject({ resource: 'events', limit: 10, used: 10, addon: { events: 5, pricePaise: 49_900 } })
    })

    it('"+5 events" costs exactly ₹499 (GST included) and lasts for this month only', async () => {
      const bought = (await P.agent.post('/api/v1/subscription/addon-events').expect(200)).body
      // ₹499 is what's paid: ₹422.88 + ₹76.12 GST, nothing added on top.
      expect(bought.payment).toMatchObject({ purpose: 'EVENT_ADDON', amountPaise: 49_900, gstPaise: 7_612, status: 'SUCCESS' })
      expect(bought.usage.events).toMatchObject({ used: 10, limit: 15, addon: 5 })
      for (let i = 11; i <= 15; i++) await newEvent(P, i).expect(201)
      await newEvent(P, 16).expect(402)
      // 30 days later a new window starts: 10 again, the add-on doesn't carry over.
      const back = (d: Date) => addDays(d, -31)
      await prisma.subscription.update({ where: { studioId: P.studioId }, data: { usageAnchor: back(new Date()), currentPeriodStart: back(new Date()) } })
      await prisma.$executeRaw`UPDATE selections SET created_at = created_at - interval '31 days' WHERE studio_id = ${P.studioId}::uuid`
      await prisma.$executeRaw`UPDATE usage_addons SET window_start = window_start - interval '31 days' WHERE studio_id = ${P.studioId}::uuid`
      expect((await meter(P)).events).toMatchObject({ used: 0, limit: 10, addon: 0 })
      await newEvent(P, 17).expect(201)
    })

    it('uploads are counted in original size: 500 GB a month', async () => {
      const [sel] = (await P.agent.get('/api/v1/selections').expect(200)).body.data
      await sign(P, sel.id, 1, 499 * GB).expect(200)
      const res = await sign(P, sel.id, 2, 501 * GB).expect(402)
      expect(res.body.error.details).toMatchObject({ resource: 'uploads', limit: 500 })
      expect(res.body.error.message).toMatch(/0 GB of 500 GB this month on Pro/)
    })

    it('3,500 photos per event: the 3,500th is fine, the 3,501st is refused', async () => {
      const sel = (await newEvent(P, 18).expect(201)).body
      expect((await meter(P)).photosPerEvent).toBe(3500)
      await expectPhotoLimit(P, sel.id, 3500, 'Pro')
    })

    it('customers pick with a heart and have no favourites; the setting is locked', async () => {
      const [sel] = (await P.agent.get('/api/v1/selections').expect(200)).body.data
      const verify = (await http().post('/api/v1/public/selection/verify').send({ code: sel.code }).expect(200)).body
      const view = (await http().get(`/api/v1/public/selection/${sel.id}`).set('X-Client-Token', verify.token).expect(200)).body
      expect(view.pickIcon).toBe('heart')
      expect(view.permissions.favorites).toBe(false)
      expect((await P.agent.patch(`/api/v1/selections/${sel.id}/settings`).send({ favoriteOption: true }).expect(402)).body.error.message).toBe('Customer favourites come with the VIP plan.')
    })
  })

  describe('VIP', () => {
    let V: SignedUp
    beforeAll(async () => {
      V = await signup(app, { plan: 'ALL_ACCESS' })
    })

    it('unlimited events (fair use), unlimited photos, no monthly upload quota; tick + heart for customers', async () => {
      const m = await meter(V)
      expect(m).toMatchObject({ planName: 'VIP', events: { limit: 300 }, photosPerEvent: null, favourites: true, addon: null })
      expect(m.uploads.limitBytes).toBeNull()
      const sel = (await newEvent(V, 1).expect(201)).body
      await V.agent.post(`/api/v1/selections/${sel.id}/photos`).attach('file', pngBuffer(30), 'a.png').expect(201)
      const verify = (await http().post('/api/v1/public/selection/verify').send({ code: sel.code }).expect(200)).body
      const view = (await http().get(`/api/v1/public/selection/${sel.id}`).set('X-Client-Token', verify.token).expect(200)).body
      expect(view.pickIcon).toBe('tick')
      expect(view.permissions.favorites).toBe(true)
      const [folder] = view.folders
      const items = (await http().get(`/api/v1/public/selection/${sel.id}/folders/${folder.id}/items`).set('X-Client-Token', verify.token).expect(200)).body.items
      await http().patch(`/api/v1/public/selection/${sel.id}/items/${items[0].id}`).set('X-Client-Token', verify.token).send({ favorite: true }).expect(200)
    })

    it('unlimited photos per event and per upload, and past the old 1 TB of uploads a month', async () => {
      const sel = (await newEvent(V, 2).expect(201)).body
      await fillPhotos(V, sel.id, 9_000) // more than the old 7,000
      await sign(V, sel.id, 1).expect(200)
      await sign(V, sel.id, 2, 1100 * GB).expect(200)
      expect((await V.agent.get('/api/v1/me/upload-limits').expect(200)).body).toMatchObject({ planCode: 'ALL_ACCESS', maxFilesPerUpload: null, maxPhotoMb: 100, uploadConcurrency: 6 })
    })

    it('unlimited events still works: well past Pro\'s 10 in a month', async () => {
      for (let i = 3; i <= 14; i++) await newEvent(V, i).expect(201)
      expect((await meter(V)).events).toMatchObject({ used: 14, limit: 300 })
    })
  })

  describe('when a plan ends', () => {
    it('grace (7 days): no new events or uploads, galleries still open; after grace they close; nothing is deleted', async () => {
      const S = await signup(app, { plan: 'PRO' })
      const sel = (await newEvent(S, 1).expect(201)).body
      const end = addDays(new Date(), -2)
      await prisma.subscription.update({ where: { studioId: S.studioId }, data: { currentPeriodEnd: end, currentPeriodStart: addDays(end, -30), status: 'GRACE' } })
      expect((await meter(S)).blocked).toBe(true)
      expect((await newEvent(S, 2).expect(402)).body.error.code).toBe('SUBSCRIPTION_READ_ONLY')
      expect((await sign(S, sel.id, 1).expect(403)).body.error.message).toBe('Renew your plan to upload')
      await http().post('/api/v1/public/selection/verify').send({ code: sel.code }).expect(200)

      await prisma.subscription.update({ where: { studioId: S.studioId }, data: { currentPeriodEnd: addDays(new Date(), -9), status: 'EXPIRED' } })
      expect((await http().post('/api/v1/public/selection/verify').send({ code: sel.code }).expect(403)).body.error.code).toBe('GALLERY_CLOSED')
      // The studio still sees everything; renewing reopens the galleries.
      await S.agent.get(`/api/v1/selections/${sel.id}`).expect(200)
      await putOnPlan(prisma, S.studioId, 'PRO')
      await http().post('/api/v1/public/selection/verify').send({ code: sel.code }).expect(200)
    })
  })
})
