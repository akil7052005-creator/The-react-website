import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { splitInclusiveGstPaise } from '@weddyzone/shared'
import { SubscriptionsService } from '../src/billing/subscriptions.service'
import { createTestApp, resetDb, setStudioState, signup, type SignedUp } from './helpers'

describe('Phase 3 — plans, credits, invoices', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let clientTN: string
  let clientKA: string

  const item = (rate: number, gstRate = 18, qty = 1) => ({ description: 'Wedding coverage', sac: '998386', qty, rate, gstRate })
  const invoice = (s: SignedUp, extra: Record<string, unknown> = {}) =>
    s.agent.post('/api/v1/invoices').send({
      clientId: clientTN,
      issueDate: '2026-09-01',
      dueDate: '2026-09-15',
      placeOfSupply: '33',
      items: [item(100000)],
      ...extra,
    })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app, { plan: 'trial' })
    B = await signup(app, { plan: 'trial' })
    await setStudioState(prisma, A.studioId, '33')
    clientTN = (await A.agent.post('/api/v1/clients').send({ name: 'Priya Raman', phone: '9840012345', stateCode: '33' }).expect(201)).body.id
    clientKA = (await A.agent.post('/api/v1/clients').send({ name: 'Ananya Iyer', phone: '9845012345', stateCode: '29' }).expect(201)).body.id
  })
  afterAll(() => app.close())

  describe('invoices', () => {
    it('requires the studio state before invoicing', async () => {
      const C = await signup(app)
      const client = (await C.agent.post('/api/v1/clients').send({ name: 'X Client', phone: '9840012345' }).expect(201)).body.id
      const res = await C.agent
        .post('/api/v1/invoices')
        .send({ clientId: client, issueDate: '2026-09-01', dueDate: '2026-09-15', placeOfSupply: '33', items: [item(1000)] })
        .expect(400)
      expect(res.body.error.message).toMatch(/state in My Profile/)
    })

    it('uses CGST + SGST within the state and IGST across states', async () => {
      const intra = (await invoice(A).expect(201)).body
      expect(intra).toMatchObject({ supplyType: 'INTRA', subtotalPaise: 10_000_000, cgstPaise: 900_000, sgstPaise: 900_000, igstPaise: 0, totalPaise: 11_800_000 })
      const inter = (await invoice(A, { clientId: clientKA, placeOfSupply: '29', items: [item(50000), item(12500.5, 5, 2)] }).expect(201)).body
      expect(inter).toMatchObject({ supplyType: 'INTER', cgstPaise: 0, sgstPaise: 0, igstPaise: 900_000 + 125_005, totalPaise: 7_500_100 + 1_025_005 })
    })

    it('numbers invoices sequentially per financial year, without gaps or duplicates', async () => {
      const C = await signup(app)
      await setStudioState(prisma, C.studioId, '33')
      const client = (await C.agent.post('/api/v1/clients').send({ name: 'Numbering Client', phone: '9840012345' }).expect(201)).body.id
      const make = (issueDate: string) =>
        C.agent.post('/api/v1/invoices').send({ clientId: client, issueDate, dueDate: issueDate, placeOfSupply: '33', items: [item(1000)] })

      // Five at once: the counter row lock gives 1..5 exactly once each.
      const parallel = await Promise.all(Array.from({ length: 5 }, () => make('2026-06-10')))
      const numbers = parallel.map((r) => r.body.number).sort()
      expect(numbers).toEqual(['INV-2026-0001', 'INV-2026-0002', 'INV-2026-0003', 'INV-2026-0004', 'INV-2026-0005'])

      // 31 March belongs to FY 2025-26; 1 April starts FY 2026-27's series again.
      expect((await make('2026-03-31').expect(201)).body.number).toBe('INV-2025-0001')
      expect((await make('2027-04-01').expect(201)).body.number).toBe('INV-2027-0001')
      expect((await make('2027-03-31').expect(201)).body.number).toBe('INV-2026-0006')
    })

    it('validates dates, line items and milestones', async () => {
      const res = await invoice(A, { dueDate: '2026-08-01', items: [{ description: '', sac: '12', qty: 0, rate: 10.123, gstRate: 7 }] }).expect(400)
      expect(res.body.error.fields).toMatchObject({
        dueDate: 'Due date must be on or after the issue date',
        'items.0.description': 'Description is required',
        'items.0.sac': 'SAC must be 4–8 digits',
        'items.0.qty': 'Quantity must be at least 1',
        'items.0.rate': 'Use at most 2 decimal places',
        'items.0.gstRate': 'Select a GST rate',
      })
      const badMilestones = await invoice(A, { milestones: [{ label: 'Advance', amount: 50000, dueDate: '2026-09-02' }] }).expect(400)
      expect(badMilestones.body.error.fields.milestones).toMatch(/invoice total is ₹1,18,000/)
    })

    it('records payments, settles milestones in order and marks the invoice paid', async () => {
      const inv = (
        await invoice(A, {
          milestones: [
            { label: 'Advance', amount: 35400, dueDate: '2026-09-02' },
            { label: 'Final', amount: 82600, dueDate: '2026-09-15' },
          ],
        }).expect(201)
      ).body
      const tooMuch = await A.agent.post(`/api/v1/invoices/${inv.id}/payments`).send({ amount: 200000, method: 'UPI', paidOn: '2026-09-02' }).expect(400)
      expect(tooMuch.body.error.fields.amount).toMatch(/balance due is ₹1,18,000/)

      const part = await A.agent.post(`/api/v1/invoices/${inv.id}/payments`).send({ amount: 35400, method: 'UPI', paidOn: '2026-09-02', reference: 'UPI123' }).expect(201)
      expect(part.body).toMatchObject({ amountPaidPaise: 3_540_000, balancePaise: 8_260_000 })
      let detail = await A.agent.get(`/api/v1/invoices/${inv.id}`).expect(200)
      expect(detail.body.milestones.map((m: { paidAt: string | null }) => Boolean(m.paidAt))).toEqual([true, false])

      const paid = await A.agent.post(`/api/v1/invoices/${inv.id}/mark-paid`).send({ method: 'CASH' }).expect(200)
      expect(paid.body).toMatchObject({ status: 'PAID', balancePaise: 0 })
      detail = await A.agent.get(`/api/v1/invoices/${inv.id}`).expect(200)
      expect(detail.body.payments).toHaveLength(2)
      expect(detail.body.milestones.every((m: { paidAt: string | null }) => m.paidAt)).toBe(true)
      expect(await prisma.notification.count({ where: { studioId: A.studioId, type: 'INVOICE_PAID' } })).toBe(1)
      await A.agent.post(`/api/v1/invoices/${inv.id}/cancel`).expect(409)
    })

    it('derives OVERDUE and filters by tab', async () => {
      const overdue = (await invoice(A, { issueDate: '2025-01-01', dueDate: '2025-01-15' }).expect(201)).body
      expect(overdue.status).toBe('OVERDUE')
      const tab = await A.agent.get('/api/v1/invoices').query({ status: 'OVERDUE' }).expect(200)
      expect(tab.body.data.map((i: { id: string }) => i.id)).toContain(overdue.id)
      const pending = await A.agent.get('/api/v1/invoices').query({ status: 'PENDING' }).expect(200)
      expect(pending.body.data.map((i: { id: string }) => i.id)).not.toContain(overdue.id)
      const summary = await A.agent.get('/api/v1/invoices/summary').expect(200)
      expect(summary.body.counts.overdue).toBeGreaterThanOrEqual(1)
      expect(summary.body.overduePaise).toBeGreaterThanOrEqual(overdue.totalPaise)
    })

    it('cancels unpaid invoices and keeps the number', async () => {
      const inv = (await invoice(A).expect(201)).body
      const res = await A.agent.post(`/api/v1/invoices/${inv.id}/cancel`).expect(200)
      expect(res.body).toMatchObject({ status: 'CANCELLED', number: inv.number, balancePaise: 0 })
    })

    it('sends invoices on WhatsApp for one credit', async () => {
      const inv = (await invoice(A).expect(201)).body
      const res = await A.agent.post(`/api/v1/invoices/${inv.id}/send`).expect(200)
      expect(decodeURIComponent(res.body.waLink)).toContain(inv.number)
      expect(res.body.message.templateKey).toBe('INVOICE_SEND')
    })

    it("keeps invoices private to the studio", async () => {
      const inv = (await invoice(A).expect(201)).body
      await B.agent.get(`/api/v1/invoices/${inv.id}`).expect(404)
      await B.agent.post(`/api/v1/invoices/${inv.id}/payments`).send({ amount: 1, method: 'UPI', paidOn: '2026-09-02' }).expect(404)
      await B.agent.post(`/api/v1/invoices/${inv.id}/cancel`).expect(404)
      await setStudioState(prisma, B.studioId, '33')
      const foreignClient = await B.agent
        .post('/api/v1/invoices')
        .send({ clientId: clientTN, issueDate: '2026-09-01', dueDate: '2026-09-15', placeOfSupply: '33', items: [item(1000)] })
        .expect(400)
      expect(foreignClient.body.error.fields.clientId).toBeDefined()
      const list = await B.agent.get('/api/v1/invoices').expect(200)
      expect(list.body.meta.total).toBe(0)
    })
  })

  describe('WhatsApp credits', () => {
    it('buys a pack through the mock payment service and logs it in the ledger', async () => {
      const before = (await A.agent.get('/api/v1/credits').expect(200)).body.balance
      const res = await A.agent.post('/api/v1/credits/purchase').send({ packCode: 'PACK_2000' }).expect(200)
      expect(res.body).toMatchObject({ creditBalance: before + 2000, testMode: true })
      // ₹1,399 is what's paid: ₹1,185.59 + ₹213.41 GST, recorded on the payment.
      expect(res.body.payment).toMatchObject({ purpose: 'CREDIT_PACK', amountPaise: 139_900, gstPaise: 21_341, status: 'SUCCESS', provider: 'mock' })
      const ledger = await prisma.creditLedger.findFirst({ where: { studioId: A.studioId, reason: 'PURCHASE' } })
      expect(ledger).toMatchObject({ delta: 2000, balanceAfter: before + 2000 })
      await A.agent.post('/api/v1/credits/purchase').send({ packCode: 'PACK_9' }).expect(400)
    })

    it('lists the message log with filters and pagination', async () => {
      const all = await A.agent.get('/api/v1/credits/messages').query({ limit: 1 }).expect(200)
      expect(all.body.meta.total).toBeGreaterThanOrEqual(1)
      expect(all.body.data).toHaveLength(1)
      const invoiceOnly = await A.agent.get('/api/v1/credits/messages').query({ type: 'INVOICE_SEND' }).expect(200)
      expect(invoiceOnly.body.data.every((m: { templateKey: string }) => m.templateKey === 'INVOICE_SEND')).toBe(true)
      const other = await B.agent.get('/api/v1/credits/messages').expect(200)
      expect(other.body.meta.total).toBe(0)
    })
  })

  describe('plans & subscriptions', () => {
    it('lists Free Subscription, Pro and VIP with prices for 1, 3, 6 and 12 months (Studio is retired)', async () => {
      const res = await A.agent.get('/api/v1/plans').expect(200)
      expect(res.body.map((p: { code: string; name: string }) => [p.code, p.name])).toEqual([
        ['STARTER', 'Free Subscription'],
        ['PRO', 'Pro'],
        ['ALL_ACCESS', 'VIP'],
      ])
      const [, pro, vip] = res.body
      // 1, 6 or 12 months (3 months is no longer sold).
      expect(pro.prices).toEqual({ MONTHLY: 60_000, QUARTERLY: null, HALF_YEARLY: 300_000, YEARLY: 500_000 })
      expect(vip.prices).toEqual({ MONTHLY: 120_000, QUARTERLY: null, HALF_YEARLY: 600_000, YEARLY: 1_000_000 })
      expect(pro.limits).toMatchObject({ eventsPerMonth: null, photosPerEvent: null, maxFilesPerUpload: null, uploadGbPerMonth: null, addonEvents: null })
      expect(vip.limits).toMatchObject({ eventsPerMonth: null, photosPerEvent: null, maxFilesPerUpload: null, uploadGbPerMonth: null, favourites: true })
      expect(res.body[0].limits).toMatchObject({ eventsTotal: 5, photosPerEvent: 3500, uploadGbTotal: 500, trialDays: 14, galleryDays: 7 })
    })

    it('buys Pro for 6 months for exactly its price (18% GST included); 3 months and the Trial itself are not for sale', async () => {
      await A.agent.post('/api/v1/subscription/change').send({ planCode: 'STARTER', cycle: 'MONTHLY' }).expect(400)
      await A.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'QUARTERLY' }).expect(400)
      const res = await A.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'HALF_YEARLY' }).expect(200)
      expect(res.body.subscription).toMatchObject({ plan: { code: 'PRO' }, cycle: 'HALF_YEARLY', isTrial: false, status: 'ACTIVE', pricePaise: 300_000 })
      // ₹3,000 is what's paid: ₹2,542.37 + ₹457.63 GST, nothing added on top.
      expect(res.body.payment).toMatchObject({ purpose: 'SUBSCRIPTION', amountPaise: 300_000, gstPaise: 45_763, status: 'SUCCESS' })
      expect(res.body.payment.invoiceNumber).toMatch(/^WZ\/\d{4}-\d{2}\/\d{5}$/)
      const sub = await prisma.subscription.findUniqueOrThrow({ where: { studioId: A.studioId } })
      // 6 months from today, and the monthly limits count from today.
      const days = (sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()) / 86_400_000
      expect(days).toBeGreaterThanOrEqual(180)
      expect(days).toBeLessThanOrEqual(185)
      expect(sub.usageAnchor?.getTime()).toBe(sub.currentPeriodStart.getTime())
      await A.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'HALF_YEARLY' }).expect(409)
    })

    it('upgrades to VIP straight away, with credit for the unused days of Pro; the GST is taken out of what is left', async () => {
      // The dialog's quote: the credit comes off the GST-inclusive price first.
      const quote = (await A.agent.get('/api/v1/subscription/quote').query({ planCode: 'ALL_ACCESS', cycle: 'YEARLY' }).expect(200)).body
      // Almost the whole 6 months of Pro (₹3,000 paid) is unused, so VIP for a year (₹10,000) costs about ₹7,000 in all.
      expect(quote.pricePaise).toBe(1_000_000)
      expect(quote.creditPaise).toBeGreaterThan(290_000)
      expect(quote.creditPaise).toBeLessThanOrEqual(300_000)
      expect(quote.payablePaise).toBe(1_000_000 - quote.creditPaise)
      const { basePaise, gstPaise } = splitInclusiveGstPaise(quote.payablePaise)
      expect(quote).toMatchObject({ basePaise, gstPaise })
      expect(quote.basePaise + quote.gstPaise).toBe(quote.payablePaise)

      const res = await A.agent.post('/api/v1/subscription/change').send({ planCode: 'ALL_ACCESS', cycle: 'YEARLY' }).expect(200)
      expect(res.body.subscription).toMatchObject({ plan: { code: 'ALL_ACCESS', name: 'VIP' }, cycle: 'YEARLY', status: 'ACTIVE' })
      const payment = await prisma.payment.findFirstOrThrow({ where: { studioId: A.studioId, purpose: 'SUBSCRIPTION', status: 'SUCCESS' }, orderBy: { createdAt: 'desc' } })
      const meta = payment.meta as { prorationPaise: number; pricePaise: number }
      expect(meta.pricePaise).toBe(1_000_000)
      // What was charged is the quote (a few seconds later, the credit may be a paisa or two less).
      expect(Math.abs(payment.amount - quote.payablePaise)).toBeLessThanOrEqual(5)
      expect(payment.amount).toBe(1_000_000 - meta.prorationPaise)
      expect(payment.gst).toBe(splitInclusiveGstPaise(payment.amount).gstPaise)
      expect(payment.description).toMatch(/credit for unused days/)
      // Its invoice: taxable value + GST = the amount charged, to the paisa.
      const invoice = (await A.agent.get(`/api/v1/subscription/payments/${payment.id}/invoice`).expect(200)).body
      expect(invoice.totalPaise).toBe(payment.amount)
      expect(invoice.taxablePaise + invoice.cgstPaise + invoice.sgstPaise + invoice.igstPaise).toBe(payment.amount)
    })

    it("refuses a period a plan isn't sold for", async () => {
      await prisma.plan.update({ where: { code: 'PRO' }, data: { prices: { MONTHLY: 60_000, YEARLY: 500_000 } } })
      const res = await B.agent.post('/api/v1/subscription/change').send({ planCode: 'PRO', cycle: 'HALF_YEARLY' }).expect(400)
      expect(res.body.error.fields.cycle).toMatch(/isn't available for 6 months/)
      await prisma.plan.update({ where: { code: 'PRO' }, data: { prices: { MONTHLY: 60_000, HALF_YEARLY: 300_000, YEARLY: 500_000 } } })
    })

    it('cancels at period end and resumes', async () => {
      const noReason = await A.agent.post('/api/v1/subscription/cancel').expect(400)
      expect(noReason.body.error.fields.reason).toBeTruthy()
      const cancelled = await A.agent.post('/api/v1/subscription/cancel').send({ reason: 'TOO_EXPENSIVE', details: 'Quiet season' }).expect(200)
      // Still the paid plan until the deadline; it just won't continue.
      expect(cancelled.body.subscription).toMatchObject({ cancelAtPeriodEnd: true, status: 'ACTIVE', readOnly: false, plan: { code: 'ALL_ACCESS' } })
      await A.agent.post('/api/v1/subscription/cancel').send({ reason: 'OTHER' }).expect(409)
      const resumed = await A.agent.post('/api/v1/subscription/resume').expect(200)
      expect(resumed.body.subscription).toMatchObject({ cancelAtPeriodEnd: false, status: 'ACTIVE' })
    })

    it('turns read-only once a cancelled period has ended (derived on read, no grace)', async () => {
      await A.agent.post('/api/v1/subscription/cancel').send({ reason: 'SWITCHING_TOOL' }).expect(200)
      await prisma.subscription.update({ where: { studioId: A.studioId }, data: { currentPeriodEnd: new Date('2020-01-01') } })
      const res = await A.agent.get('/api/v1/subscription').expect(200)
      expect(res.body.subscription).toMatchObject({ status: 'CANCELLED', readOnly: true, plan: { code: 'ALL_ACCESS' } })
      const me = await A.agent.get('/api/v1/auth/me').expect(200)
      expect(me.body.studio.plan.code).toBe('ALL_ACCESS')
    })

    it('reports usage: trial events and uploads', async () => {
      const res = await B.agent.get('/api/v1/subscription').expect(200)
      const keys = res.body.usage.map((u: { key: string }) => u.key)
      expect(keys).toEqual(['events', 'storage', 'albums', 'credits'])
      expect(res.body.usage[0]).toMatchObject({ used: 0, limit: 5 })
      expect(res.body.usage[1]).toMatchObject({ used: 0, limit: 500, unit: 'GB' })
    })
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
