import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { invoiceTaxRows } from '@weddyzone/shared'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// Settings → Billing & tax → "Enable tax on invoices", its GSTIN, and what it does to new invoices.

const TN_GSTIN = '33AAAAA0000A1Z9' // Tamil Nadu
const KA_GSTIN = '29AAAAA0000A1ZY' // Karnataka

describe('Billing & tax settings', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp // Tamil Nadu, no GSTIN saved
  let B: SignedUp // Tamil Nadu, GSTIN already saved
  let C: SignedUp // Tamil Nadu, no GSTIN; used to check other studios are not touched
  let D: SignedUp // Tamil Nadu, no GSTIN; the inline GSTIN form

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    C = await signup(app)
    D = await signup(app)
    for (const s of [A, B, C, D]) await setStudioState(prisma, s.studioId, '33')
    await prisma.studio.update({ where: { id: B.studioId }, data: { gstin: TN_GSTIN } })
  })
  afterAll(() => app.close())

  const tax = async (who: SignedUp) => (await who.agent.get('/api/v1/settings/tax').expect(200)).body
  const put = (who: SignedUp, body: unknown) => who.agent.put('/api/v1/settings/tax').send(body as object)
  const saved = (who: SignedUp) => prisma.studio.findUniqueOrThrow({ where: { id: who.studioId }, select: { gstin: true, taxEnabled: true } })

  /** A booking for ₹1,00,000 (GST included at 18%) and its invoice, with the customer in `place`; returns the invoice as the studio sees it. */
  const invoiceFor = async (who: SignedUp, place: string, customer = 'Divya') => {
    const booking = (await who.agent.post('/api/v1/bookings').send({ customerName: customer, phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), location: 'Madurai', orderPrice: 100000, advance: 0 }).expect(201)).body
    const made = (
      await who.agent
        .post('/api/v1/booking-invoices')
        .send({ bookingId: booking.id, description: 'Wedding photography', issueDate: isoDaysFromToday(0), dueDate: isoDaysFromToday(15), amount: 100000, gstRate: 18, priceIncludesGst: true, placeOfSupply: place })
        .expect(201)
    ).body
    return { ...(await who.agent.get(`/api/v1/invoices/${made.id}`).expect(200)).body, bookingId: booking.id as string }
  }

  // ---------------------------------------------------------------- step 1: the toggle and its default

  it('step 1: a studio with no GSTIN starts OFF; one with a GSTIN on file starts ON', async () => {
    expect(await tax(A)).toEqual({ enabled: false, gstin: null })
    expect(await tax(B)).toEqual({ enabled: true, gstin: TN_GSTIN })
  })

  it('step 1: a studio with a GSTIN can switch it off and on again, freely', async () => {
    expect((await put(B, { enabled: false }).expect(200)).body).toEqual({ enabled: false, gstin: TN_GSTIN })
    expect(await tax(B)).toEqual({ enabled: false, gstin: TN_GSTIN })
    expect((await put(B, { enabled: true }).expect(200)).body.enabled).toBe(true)
    expect(await tax(B)).toMatchObject({ enabled: true })
  })

  it('step 1: it cannot be turned on without a GSTIN, and nothing changes', async () => {
    const res = await put(A, { enabled: true }).expect(400)
    expect(res.body.error.fields.gstin).toMatch(/GSTIN/)
    expect(await tax(A)).toEqual({ enabled: false, gstin: null })
    expect(await saved(A)).toEqual({ gstin: null, taxEnabled: null })
  })

  it('step 1: turning it off is allowed without a GSTIN, and a bad body is refused', async () => {
    await put(A, { enabled: false }).expect(200)
    await put(A, { enabled: 'yes' }).expect(400)
    await put(A, {}).expect(400)
  })

  it("step 1: one studio's choice never reaches another, and the page needs a login", async () => {
    expect(await tax(C)).toEqual({ enabled: false, gstin: null })
    expect(await tax(B)).toMatchObject({ enabled: true })
    await request(app.getHttpServer()).get('/api/v1/settings/tax').expect(401)
    await request(app.getHttpServer()).put('/api/v1/settings/tax').send({ enabled: false }).expect(401)
  })

  // ---------------------------------------------------------------- step 2: the GSTIN entered right at the toggle

  it('step 2: a studio with no GSTIN enters it at the toggle: saved and turned ON in one step', async () => {
    const res = await put(D, { enabled: true, gstin: TN_GSTIN }).expect(200)
    expect(res.body).toEqual({ enabled: true, gstin: TN_GSTIN })
    expect(await saved(D)).toEqual({ gstin: TN_GSTIN, taxEnabled: true })
    expect(await tax(D)).toEqual({ enabled: true, gstin: TN_GSTIN })
  })

  it('step 2: the GSTIN is tidied (capitals, no spaces) and checked; a wrong one saves nothing and leaves tax OFF', async () => {
    expect((await put(C, { enabled: true, gstin: '33 aaaaa 0000 a1z9' }).expect(200)).body.gstin).toBe(TN_GSTIN)
    await prisma.studio.update({ where: { id: C.studioId }, data: { gstin: null, taxEnabled: null } })

    for (const bad of ['', 'ABC', '33AAAAA0000A1Z8', '00AAAAA0000A1Z9', 123]) {
      const res = await put(C, { enabled: true, gstin: bad }).expect(400)
      expect(res.body.error.fields.gstin).toBeTruthy()
    }
    expect(await saved(C)).toEqual({ gstin: null, taxEnabled: null })
    expect(await tax(C)).toEqual({ enabled: false, gstin: null })
  })

  it("step 2: a GSTIN from another state than the studio's is refused, with the reason, and saves nothing", async () => {
    const before = await saved(A)
    const res = await put(A, { enabled: true, gstin: KA_GSTIN }).expect(400)
    expect(res.body.error.fields.gstin).toBe(
      "This GSTIN is registered in Karnataka, but your studio's state is Tamil Nadu. Change your state in Studio details first, or check the GSTIN.",
    )
    expect(await saved(A)).toEqual(before)
    // Once the studio's state is Karnataka, the same GSTIN is accepted.
    await setStudioState(prisma, A.studioId, '29')
    await put(A, { enabled: true, gstin: KA_GSTIN }).expect(200)
    expect(await saved(A)).toEqual({ gstin: KA_GSTIN, taxEnabled: true })
    await setStudioState(prisma, A.studioId, '33')
    await prisma.studio.update({ where: { id: A.studioId }, data: { gstin: null, taxEnabled: null } })
  })

  it('step 2: a studio that already has a GSTIN never sees the form again; Change only changes the GSTIN, not the toggle', async () => {
    expect((await put(B, { enabled: false }).expect(200)).body.enabled).toBe(false)
    const changed = await put(B, { gstin: '33ABCDE1234F1Z7' }).expect(200)
    expect(changed.body).toEqual({ enabled: false, gstin: '33ABCDE1234F1Z7' }) // still OFF
    await put(B, { enabled: true }).expect(200)
    expect(await tax(B)).toEqual({ enabled: true, gstin: '33ABCDE1234F1Z7' })
    await put(B, { gstin: TN_GSTIN }).expect(200)
  })

  // ---------------------------------------------------------------- step 3: CGST + SGST or IGST, per invoice

  describe("step 3: tax type from the studio's state and the customer's state", () => {
    let E: SignedUp // Tamil Nadu, GSTIN on file, tax on
    let F: SignedUp // Tamil Nadu, no GSTIN: tax off, as today

    beforeAll(async () => {
      E = await signup(app)
      F = await signup(app)
      for (const s of [E, F]) await setStudioState(prisma, s.studioId, '33')
      await prisma.studio.update({ where: { id: E.studioId }, data: { gstin: TN_GSTIN } })
    })

    it('customer in the same state: Taxable value + CGST + SGST, no IGST', async () => {
      const inv = await invoiceFor(E, '33')
      expect(inv.supplierGstin).toBe(TN_GSTIN)
      expect(inv.supplyType).toBe('INTRA')
      expect(inv.cgstPaise).toBeGreaterThan(0)
      expect(inv.sgstPaise).toBe(inv.cgstPaise)
      expect(inv.igstPaise).toBe(0)
      expect(invoiceTaxRows(inv).map((r) => r.label)).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)'])
      expect(inv.subtotalPaise + inv.cgstPaise + inv.sgstPaise).toBe(inv.totalPaise)
      expect(inv.totalPaise).toBe(10_000_000)
    })

    it('customer in another state: Taxable value + one IGST line, no CGST or SGST', async () => {
      const inv = await invoiceFor(E, '29', 'Karan')
      expect(inv.supplierGstin).toBe(TN_GSTIN)
      expect(inv.supplyType).toBe('INTER')
      expect(inv.igstPaise).toBeGreaterThan(0)
      expect(inv.cgstPaise).toBe(0)
      expect(inv.sgstPaise).toBe(0)
      expect(invoiceTaxRows(inv).map((r) => r.label)).toEqual(['Taxable value', 'IGST (18%)'])
      expect(inv.subtotalPaise + inv.igstPaise).toBe(inv.totalPaise)
      expect(inv.totalPaise).toBe(10_000_000)
    })

    it('the invoice list says the same for each invoice', async () => {
      const list = (await E.agent.get('/api/v1/invoices').expect(200)).body.data as { supplierGstin: string | null; supplyType: string }[]
      expect(list.map((i) => i.supplyType).sort()).toEqual(['INTER', 'INTRA'])
      expect(list.every((i) => i.supplierGstin === TN_GSTIN)).toBe(true)
    })

    it('a studio with no GSTIN, tax off: no GSTIN on the invoice and no tax lines; the amounts are as before', async () => {
      for (const place of ['33', '29']) {
        const inv = await invoiceFor(F, place, 'Meena ' + place)
        expect(inv.supplierGstin).toBeNull()
        expect(invoiceTaxRows(inv)).toEqual([])
        expect(inv.totalPaise).toBe(10_000_000)
        expect(inv.supplyType).toBe(place === '33' ? 'INTRA' : 'INTER') // computed as always, just not shown
      }
    })
  })

  // ---------------------------------------------------------------- step 5: invoices already made stay as they were

  describe('step 5: invoices already made are never recalculated or changed', () => {
    let G: SignedUp // Tamil Nadu, GSTIN saved
    const detail = async (id: string) => (await G.agent.get(`/api/v1/invoices/${id}`).expect(200)).body
    const row = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true, milestones: true, payments: true } })
    const OTHER_TN_GSTIN = '33ABCDE1234F1Z7'

    beforeAll(async () => {
      G = await signup(app)
      await setStudioState(prisma, G.studioId, '33')
      await prisma.studio.update({ where: { id: G.studioId }, data: { gstin: TN_GSTIN } })
    })

    it('an invoice made with tax OFF stays without tax lines when tax is turned ON later; the next one has them', async () => {
      await put(G, { enabled: false }).expect(200)
      const x = await invoiceFor(G, '33', 'Old customer')
      expect(x.supplierGstin).toBeNull()
      const before = { body: await detail(x.id), row: await row(x.id) }

      await put(G, { enabled: true }).expect(200)
      const y = await invoiceFor(G, '29', 'New customer')
      expect(y.supplierGstin).toBe(TN_GSTIN)
      expect(y.supplyType).toBe('INTER')

      expect(await detail(x.id)).toEqual(before.body)
      expect(await row(x.id)).toEqual(before.row)
    })

    it('changing the GSTIN, or turning tax OFF, changes none of the invoices already made', async () => {
      const list = async () => (await G.agent.get('/api/v1/invoices?limit=50').expect(200)).body.data as { id: string }[]
      const ids = (await list()).map((i) => i.id)
      expect(ids).toHaveLength(2)
      const before = await Promise.all(ids.map(async (id) => ({ id, body: await detail(id), row: await row(id) })))

      // A new GSTIN: invoices made from now on carry it; the earlier ones keep the old one.
      await put(G, { gstin: OTHER_TN_GSTIN }).expect(200)
      const z = await invoiceFor(G, '33', 'Third customer')
      expect(z.supplierGstin).toBe(OTHER_TN_GSTIN)
      expect(z.supplyType).toBe('INTRA')

      // Tax OFF: the next invoice has none; every earlier one still shows what it showed.
      await put(G, { enabled: false }).expect(200)
      const w = await invoiceFor(G, '33', 'Fourth customer')
      expect(w.supplierGstin).toBeNull()

      for (const b of before) {
        expect(await detail(b.id)).toEqual(b.body)
        expect(await row(b.id)).toEqual(b.row)
      }
      expect((await detail(z.id)).supplierGstin).toBe(OTHER_TN_GSTIN)
      expect(await detail(z.id)).toMatchObject({ supplyType: 'INTRA', totalPaise: 10_000_000 })
    })

    it('recording a payment or cancelling does not touch the tax lines of an invoice', async () => {
      const taxed = (await G.agent.get('/api/v1/invoices?limit=50').expect(200)).body.data.find((i: { supplierGstin: string | null }) => i.supplierGstin === TN_GSTIN) as { id: string }
      const before = await detail(taxed.id)
      const paid = (await G.agent.post(`/api/v1/invoices/${taxed.id}/payments`).send({ amount: 1000, method: 'UPI', paidOn: isoDaysFromToday(0) }).expect(201)).body
      expect(paid).toMatchObject({ supplierGstin: TN_GSTIN, subtotalPaise: before.subtotalPaise, cgstPaise: before.cgstPaise, sgstPaise: before.sgstPaise, igstPaise: before.igstPaise, totalPaise: before.totalPaise })
      const cancelled = await G.agent.post(`/api/v1/invoices/${taxed.id}/cancel`).expect(409) // it has a payment now
      expect(cancelled.status).toBe(409)
      expect(await detail(taxed.id)).toMatchObject({ supplierGstin: TN_GSTIN, igstPaise: before.igstPaise })
    })

    it("an Update (the booking's next invoice) is a new invoice, so it follows the setting now; the earlier version stays as it was", async () => {
      await put(G, { enabled: true }).expect(200)
      const first = await invoiceFor(G, '33', 'Fifth customer')
      expect(first.supplierGstin).toBe(OTHER_TN_GSTIN)
      const firstBefore = await detail(first.id)

      await put(G, { enabled: false }).expect(200)
      const second = (await G.agent.post(`/api/v1/booking-invoices/${first.bookingId}/payments`).send({ amount: 1000, method: 'UPI', paidOn: isoDaysFromToday(0) }).expect(201)).body
      expect(second.id).not.toBe(first.id)
      expect(second.supplierGstin).toBeNull()
      expect(second.totalPaise).toBe(firstBefore.totalPaise)
      // Its content is untouched; the only difference is that its page now lists the newer version.
      const content = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'versions' && k !== 'replacedBy'))
      expect(content(await detail(first.id))).toEqual(content(firstBefore))
      expect((await detail(first.id)).replacedBy).toMatchObject({ id: second.id })
    })
  })
})
