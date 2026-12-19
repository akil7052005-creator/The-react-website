import './reviews-flag-on'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { createAdmin } from '../prisma/create-admin'
import { restoreReviewsFlag } from './reviews-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Reviews with REVIEWS_ENABLED on (reviews-off.e2e-spec.ts checks it off).

const DAY = 86_400_000

describe('Reviews', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let admin: ReturnType<typeof request.agent>
  let s: { id: string; code: string }
  let token: string
  const pub = () => request(app.getHttpServer())
  const review = (path = '') => `/api/v1/public/selection/${s.id}/review${path}`

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    s = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena Raj', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    token = (await pub().post('/api/v1/public/selection/verify').send({ code: s.code }).expect(200)).body.token
    const created = await createAdmin(prisma, { email: 'ops-reviews@wedmanage.test', name: 'Ops' })
    admin = request.agent(app.getHttpServer())
    await admin.post('/api/v1/auth/login').send({ email: created.email, password: created.password }).expect(200)
  })
  afterAll(async () => {
    restoreReviewsFlag()
    await app?.close()
  })

  it('is on in /auth/me', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.reviews).toBe(true)
  })

  describe('A) customer rates the studio', () => {
    it('needs the customer’s token for this project', async () => {
      await pub().get(review()).expect(403)
      await pub().get(review()).set('X-Client-Token', 'nonsense').expect(403)
      const other = (await B.agent.post('/api/v1/selections/details').send({ customerName: 'Ravi', customerPhone: '98400 22222', eventName: 'Reception', quota: 5 }).expect(201)).body
      await pub().get(`/api/v1/public/selection/${other.id}/review`).set('X-Client-Token', token).expect(403)
    })

    it('X hides it for the visit only: the prompt still shows next time', async () => {
      expect((await pub().get(review()).set('X-Client-Token', token).expect(200)).body).toMatchObject({ show: true })
      await pub().post(review('/dismiss')).set('X-Client-Token', token).expect(204)
      await pub().post(review('/dismiss')).set('X-Client-Token', token).expect(204)
      expect((await pub().get(review()).set('X-Client-Token', token).expect(200)).body.show).toBe(true)
      expect((await prisma.reviewPromptState.findUniqueOrThrow({ where: { promptKey: `customer:${s.id}` } })).dismissCount).toBe(2)
    })

    it('validates, then takes one review per project; the studio is notified; no Google prompt without a link', async () => {
      await pub().post(review()).set('X-Client-Token', token).send({ rating: 0 }).expect(400)
      await pub().post(review()).set('X-Client-Token', token).send({ rating: 5, text: 'x'.repeat(1001) }).expect(400)
      const r = (await pub().post(review()).set('X-Client-Token', token).send({ rating: 5, text: '<script>alert(1)</script> Lovely photos!' }).expect(201)).body
      expect(r).toEqual({ googleReviewUrl: null })
      await pub().post(review()).set('X-Client-Token', token).send({ rating: 4 }).expect(409)
      expect((await pub().get(review()).set('X-Client-Token', token).expect(200)).body.show).toBe(false)

      const saved = await prisma.customerReview.findUniqueOrThrow({ where: { projectId: s.id } })
      expect(saved).toMatchObject({ studioId: A.studioId, customerName: 'Meena Raj', eventName: 'Wedding', rating: 5, selectionCode: s.code, showOnWebsite: false, hidden: false })
      expect(saved.text).toBe('<script>alert(1)</script> Lovely photos!') // stored as typed; shown as plain text
      const bell = (await A.agent.get('/api/v1/notifications').expect(200)).body.data
      expect(bell[0]).toMatchObject({ title: '⭐⭐⭐⭐⭐ New review from Meena Raj', link: `/reviews?review=${s.id}` })
      expect(bell[0].body).toMatch(/^\(Wedding\)/)
    })

    it('4–5 stars offer the studio’s Google link; 1–3 stars don’t', async () => {
      await A.agent.put('/api/v1/reviews/settings').send({ googleReviewUrl: 'http://not-https.example' }).expect(400)
      await A.agent.put('/api/v1/reviews/settings').send({ googleReviewUrl: 'https://g.page/r/golden/review' }).expect(200)
      expect((await A.agent.get('/api/v1/reviews/settings').expect(200)).body.googleReviewUrl).toBe('https://g.page/r/golden/review')
      for (const [rating, expected] of [
        [4, 'https://g.page/r/golden/review'],
        [3, null],
      ] as const) {
        const t = (await A.agent.post('/api/v1/selections/details').send({ customerName: `C${rating}`, customerPhone: '98400 33333', eventName: `Event ${rating}`, quota: 5 }).expect(201)).body
        const tok = (await pub().post('/api/v1/public/selection/verify').send({ code: t.code }).expect(200)).body.token
        const out = (await pub().post(`/api/v1/public/selection/${t.id}/review`).set('X-Client-Token', tok).send({ rating }).expect(201)).body
        expect(out.googleReviewUrl).toBe(expected)
      }
    })

    it('Reviews page: summary, filters, website toggle, hide; another studio sees none of it', async () => {
      const list = (await A.agent.get('/api/v1/reviews').expect(200)).body
      expect(list.summary).toEqual({ average: 4, total: 3, five: 1, four: 1, threeOrLess: 1 })
      expect(list.meta).toEqual({ page: 1, limit: 10, total: 3 })
      expect((await A.agent.get('/api/v1/reviews?rating=low').expect(200)).body.data.map((r: { rating: number }) => r.rating)).toEqual([3])
      expect((await A.agent.get('/api/v1/reviews?rating=5').expect(200)).body.meta.total).toBe(1)
      const tomorrow = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10)
      expect((await A.agent.get(`/api/v1/reviews?from=${tomorrow}`).expect(200)).body.meta.total).toBe(0)
      await A.agent.get('/api/v1/reviews?limit=7').expect(400)
      expect((await A.agent.get('/api/v1/reviews/projects').expect(200)).body[s.id]).toBe(5)

      const five = list.data.find((r: { rating: number }) => r.rating === 5)
      // Studio isolation.
      expect((await B.agent.get('/api/v1/reviews').expect(200)).body.meta.total).toBe(0)
      await B.agent.patch(`/api/v1/reviews/${five.id}/website`).send({ on: true }).expect(404)
      await B.agent.patch(`/api/v1/reviews/${five.id}/hide`).expect(404)

      // My Website shows only the chosen ones.
      const { slug } = await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })
      expect((await pub().get(`/api/v1/public/sites/${slug}/reviews`).expect(200)).body).toEqual([])
      expect((await A.agent.patch(`/api/v1/reviews/${five.id}/website`).send({ on: true }).expect(200)).body.showOnWebsite).toBe(true)
      const site = (await pub().get(`/api/v1/public/sites/${slug}/reviews`).expect(200)).body
      expect(site).toEqual([expect.objectContaining({ customerName: 'Meena Raj', eventName: 'Wedding', rating: 5 })])

      // No editing: there is no endpoint that changes rating or text.
      await A.agent.patch(`/api/v1/reviews/${five.id}`).send({ rating: 1 }).expect(404)
      await A.agent.put(`/api/v1/reviews/${five.id}`).send({ text: 'x' }).expect(404)

      // Hide: gone from the list, the summary, the badge and the website.
      await A.agent.patch(`/api/v1/reviews/${five.id}/hide`).expect(204)
      const after = (await A.agent.get('/api/v1/reviews').expect(200)).body
      expect(after.summary).toMatchObject({ total: 2, five: 0 })
      expect((await pub().get(`/api/v1/public/sites/${slug}/reviews`).expect(200)).body).toEqual([])
      expect((await A.agent.get('/api/v1/reviews/projects').expect(200)).body[s.id]).toBeUndefined()
      // Still one review per project.
      await pub().post(review()).set('X-Client-Token', token).send({ rating: 2 }).expect(409)
    })
  })

  describe('B) studio rates Wedmanage', () => {
    it('waits for 7 days of use or a sent selection', async () => {
      expect((await B.agent.get('/api/v1/reviews/app-prompt').expect(200)).body).toEqual({ show: false, allowNever: false })
      const t = (await B.agent.post('/api/v1/selections/details').send({ customerName: 'Lata', customerPhone: '98400 44444', eventName: 'Mehendi', quota: 5 }).expect(201)).body
      await B.agent.patch(`/api/v1/selections/${t.id}/sent`).send({ via: 'whatsapp' }).expect(200)
      expect((await B.agent.get('/api/v1/reviews/app-prompt').expect(200)).body).toEqual({ show: true, allowNever: false })
      // An old studio qualifies without sending.
      await prisma.studio.update({ where: { id: A.studioId }, data: { createdAt: new Date(Date.now() - 8 * DAY) } })
      expect((await A.agent.get('/api/v1/reviews/app-prompt').expect(200)).body.show).toBe(true)
    })

    it('X: 3 days quiet; after 3 X clicks "Don’t show again" appears and ends it', async () => {
      const prompt = async () => (await A.agent.get('/api/v1/reviews/app-prompt').expect(200)).body
      const ago = (days: number) => prisma.reviewPromptState.update({ where: { promptKey: `studio:${A.studioId}` }, data: { lastDismissedAt: new Date(Date.now() - days * DAY) } })
      await A.agent.post('/api/v1/reviews/app-prompt/never').expect(400) // not offered yet
      for (let i = 1; i <= 3; i++) {
        expect((await A.agent.post('/api/v1/reviews/app-prompt/dismiss').expect(200)).body.dismissCount).toBe(i)
        expect((await prompt()).show).toBe(false)
        await ago(2)
        expect((await prompt()).show).toBe(false)
        await ago(3)
        expect(await prompt()).toEqual({ show: true, allowNever: i >= 3 })
      }
      await A.agent.post('/api/v1/reviews/app-prompt/never').expect(204)
      expect((await prompt()).show).toBe(false)
      await ago(30)
      expect((await prompt()).show).toBe(false)
    })

    it('submitting ends the popup; one per studio', async () => {
      await B.agent.post('/api/v1/reviews/app').send({ rating: 9 }).expect(400)
      await B.agent.post('/api/v1/reviews/app').send({ rating: 5, text: 'Saves us hours every wedding <b>!</b>', publicOk: true }).expect(201)
      await B.agent.post('/api/v1/reviews/app').send({ rating: 4 }).expect(409)
      expect((await B.agent.get('/api/v1/reviews/app-prompt').expect(200)).body.show).toBe(false)
      await A.agent.post('/api/v1/reviews/app').send({ rating: 3, text: 'Good', publicOk: false }).expect(201)
    })

    it('a studio review the studio allowed is on the home page by itself; one it did not allow never is; the admin can switch off or hide', async () => {
      await A.agent.get('/api/v1/admin/app-reviews').expect(403)
      const list = (await admin.get('/api/v1/admin/app-reviews').expect(200)).body
      expect(list.summary).toEqual({ total: 2, average: 4 })
      const allowed = list.data.find((r: { publicOk: boolean }) => r.publicOk)
      const notAllowed = list.data.find((r: { publicOk: boolean }) => !r.publicOk)
      expect(allowed.showOnHome).toBe(true)
      expect(notAllowed.showOnHome).toBe(false)

      // No admin step: it is already there.
      const home = (await pub().get('/api/v1/public/app-reviews').expect(200)).body
      expect(home).toMatchObject({ average: 5, total: 1, reviews: [{ rating: 5, text: 'Saves us hours every wedding <b>!</b>' }] })
      expect(home.reviews[0].studioName).toMatch(/^Test Studio/)

      // The studio that said no stays off, whatever the admin does.
      await admin.patch(`/api/v1/admin/app-reviews/${notAllowed.id}/home`).send({ on: true }).expect(409)

      // The admin can still take one down, put it back, and hide it.
      await admin.patch(`/api/v1/admin/app-reviews/${allowed.id}/home`).send({ on: false }).expect(200)
      expect((await pub().get('/api/v1/public/app-reviews').expect(200)).body.total).toBe(0)
      await admin.patch(`/api/v1/admin/app-reviews/${allowed.id}/home`).send({ on: true }).expect(200)
      expect((await pub().get('/api/v1/public/app-reviews').expect(200)).body.total).toBe(1)
      await admin.patch(`/api/v1/admin/app-reviews/${allowed.id}/hide`).expect(204)
      expect((await pub().get('/api/v1/public/app-reviews').expect(200)).body.total).toBe(0)
      expect((await admin.get('/api/v1/admin/app-reviews').expect(200)).body.summary.total).toBe(1)
      expect(await prisma.adminAuditLog.count({ where: { action: { startsWith: 'app_review.' } } })).toBe(3)
    })

    it('admin: a couple’s review can go on the home page only while the studio shows it on its website', async () => {
      const home = async () => (await pub().get('/api/v1/public/app-reviews').expect(200)).body
      const mine = await prisma.customerReview.findUniqueOrThrow({ where: { projectId: s.id } })
      await prisma.customerReview.update({ where: { id: mine.id }, data: { showOnWebsite: false, hidden: false } })
      await A.agent.get('/api/v1/admin/app-reviews/couples').expect(403)
      expect((await admin.get('/api/v1/admin/app-reviews/couples').expect(200)).body).toEqual([])
      await admin.patch(`/api/v1/admin/app-reviews/couples/${mine.id}/home`).send({ on: true }).expect(404)

      await A.agent.patch(`/api/v1/reviews/${mine.id}/website`).send({ on: true }).expect(200)
      expect((await home()).reviews).toEqual([]) // the studio showing it is not enough
      expect((await admin.get('/api/v1/admin/app-reviews/couples').expect(200)).body).toEqual([
        expect.objectContaining({ id: mine.id, customerName: 'Meena Raj', showOnHome: false }),
      ])
      await admin.patch(`/api/v1/admin/app-reviews/couples/${mine.id}/home`).send({ on: true }).expect(200)
      expect(await home()).toEqual({
        on: true,
        average: null,
        total: 0,
        reviews: [expect.objectContaining({ audience: 'couple', customerName: 'Meena Raj', studioName: expect.stringMatching(/^Test Studio/), rating: mine.rating })],
      })

      // The studio taking it off its website takes it off the home page too.
      await A.agent.patch(`/api/v1/reviews/${mine.id}/website`).send({ on: false }).expect(200)
      expect((await home()).reviews).toEqual([])
      expect(await prisma.adminAuditLog.count({ where: { action: 'customer_review.home' } })).toBe(1)
    })
  })

  describe('C) a visitor rates Wedmanage from the home page', () => {
    const post = (body: object) => pub().post('/api/v1/public/app-reviews').send(body)
    const home = async () => (await pub().get('/api/v1/public/app-reviews').expect(200)).body
    const visitorCards = async () => (await home()).reviews.filter((r: { audience: string }) => r.audience === 'visitor')

    it('checks the name, the rating and the length of the text', async () => {
      await post({ rating: 5 }).expect(400)
      await post({ name: 'A', rating: 5 }).expect(400)
      await post({ name: 'Priya', rating: 0 }).expect(400)
      await post({ name: 'Priya', rating: 6 }).expect(400)
      await post({ name: 'Priya', rating: 5, text: 'x'.repeat(501) }).expect(400)
      expect(await prisma.appReview.count({ where: { source: 'VISITOR' } })).toBe(0)
    })

    it('is stored with no studio, tagged VISITOR, and is on the home page at once; the admin can switch it off or hide it', async () => {
      const body = { name: '  Priya   Raman ', rating: 5, text: 'Easy to use <b>and quick</b>' }
      expect((await post(body).expect(201)).body).toEqual({ ok: true })
      const row = await prisma.appReview.findFirstOrThrow({ where: { source: 'VISITOR' } })
      expect(row).toMatchObject({ studioId: null, userId: null, source: 'VISITOR', visitorName: 'Priya Raman', rating: 5, text: 'Easy to use <b>and quick</b>', publicOk: true, showOnHome: true, hidden: false })

      // Admin → App Reviews lists it with the same Show on Home switch as a studio's review, already on.
      await A.agent.patch(`/api/v1/admin/app-reviews/${row.id}/home`).send({ on: false }).expect(403)
      const listed = (await admin.get('/api/v1/admin/app-reviews').expect(200)).body.data.find((r: { id: string }) => r.id === row.id)
      expect(listed).toMatchObject({ source: 'VISITOR', studioId: null, studioName: 'Priya Raman', publicOk: true, showOnHome: true, rating: 5 })

      const h = await home()
      expect(h.on).toBe(true)
      expect(await visitorCards()).toEqual([{ audience: 'visitor', studioName: 'Wedmanage', studioLogoUrl: null, customerName: 'Priya Raman', rating: 5, text: 'Easy to use <b>and quick</b>' }])
      expect(h.total).toBe(1)
      expect(h.average).toBe(5)

      await admin.patch(`/api/v1/admin/app-reviews/${row.id}/home`).send({ on: false }).expect(200)
      expect(await visitorCards()).toEqual([])
      await admin.patch(`/api/v1/admin/app-reviews/${row.id}/home`).send({ on: true }).expect(200)
      expect(await visitorCards()).toHaveLength(1)
      await admin.patch(`/api/v1/admin/app-reviews/${row.id}/hide`).expect(204)
      expect((await admin.get('/api/v1/admin/app-reviews').expect(200)).body.data.some((r: { id: string }) => r.id === row.id)).toBe(false)
    })

    it('the hidden "website" field catches bots: the answer is the same, nothing is stored', async () => {
      const before = await prisma.appReview.count()
      expect((await post({ name: 'Bot', rating: 5, text: 'buy now', website: 'http://spam.example' }).expect(201)).body).toEqual({ ok: true })
      expect(await prisma.appReview.count()).toBe(before)
    })

    it('studio reviews are unchanged: still one per studio, with their studio', async () => {
      const studioRows = await prisma.appReview.findMany({ where: { source: 'STUDIO' } })
      expect(studioRows.length).toBeGreaterThan(0)
      for (const r of studioRows) expect(r.studioId).not.toBeNull()
      await A.agent.post('/api/v1/reviews/app').send({ rating: 2 }).expect(409)
    })

    it('is limited to ten an hour per address', async () => {
      let limited = 0
      for (let i = 0; i < 6; i++) if ((await post({ name: 'Rapid', rating: 4 })).status === 429) limited++
      expect(limited).toBeGreaterThan(0)
    })

    it('the migration switches on the reviews that were waiting: allowed and not hidden; the rest stay off', async () => {
      const make = (name: string, data: object) =>
        prisma.appReview.create({ data: { source: 'VISITOR', visitorName: name, rating: 5, publicOk: true, showOnHome: false, ...data } })
      const waiting = await make('Waiting visitor', {})
      const hidden = await make('Hidden visitor', { hidden: true })
      const refused = await make('Refused visitor', { publicOk: false })
      const sql = readFileSync(join(__dirname, '../prisma/migrations/20261223090000_reviews_show_on_home_by_default/migration.sql'), 'utf8')
      await prisma.$executeRawUnsafe(sql)
      const on = async (id: string) => (await prisma.appReview.findUniqueOrThrow({ where: { id } })).showOnHome
      expect(await on(waiting.id)).toBe(true)
      expect(await on(hidden.id)).toBe(false)
      expect(await on(refused.id)).toBe(false)
      await prisma.appReview.deleteMany({ where: { id: { in: [waiting.id, hidden.id, refused.id] } } })
    })
  })
})
