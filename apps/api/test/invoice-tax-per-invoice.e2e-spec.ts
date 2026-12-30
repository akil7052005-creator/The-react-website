import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// The Create Invoice form's "Charge GST on this invoice" switch: it decides that one invoice (what is saved on it
// when it is made) and never changes the studio's Billing setting or any invoice already made.

const TN_GSTIN = '33AAAAA0000A1Z9'

describe('Create invoice: GST on or off for this invoice only', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let none: SignedUp // no GSTIN saved
  let on: SignedUp // GSTIN saved, setting follows it (ON)
  let off: SignedUp // GSTIN saved, setting turned OFF
  const clients = new Map<string, string>()

  const make = (who: SignedUp, extra: Record<string, unknown> = {}) =>
    who.agent.post('/api/v1/invoices').send({
      clientId: clients.get(who.studioId),
      issueDate: '2026-12-30',
      dueDate: '2027-01-14',
      placeOfSupply: '33',
      items: [{ description: 'Wedding coverage', sac: '998386', qty: 1, rate: 100000, gstRate: 18 }],
      ...extra,
    })
  const saved = (who: SignedUp) => prisma.studio.findUniqueOrThrow({ where: { id: who.studioId }, select: { gstin: true, taxEnabled: true } })
  const row = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id }, include: { items: true } })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    none = await signup(app)
    on = await signup(app)
    off = await signup(app)
    for (const s of [none, on, off]) {
      await setStudioState(prisma, s.studioId, '33')
      clients.set(s.studioId, (await s.agent.post('/api/v1/clients').send({ name: 'Priya Raman', phone: '9840012345', stateCode: '33' }).expect(201)).body.id)
    }
    await prisma.studio.update({ where: { id: on.studioId }, data: { gstin: TN_GSTIN } })
    await prisma.studio.update({ where: { id: off.studioId }, data: { gstin: TN_GSTIN, taxEnabled: false } })
  })
  afterAll(() => app.close())

  it('without the switch the studio setting decides, as before', async () => {
    expect((await make(none).expect(201)).body.supplierGstin).toBeNull()
    expect((await make(on).expect(201)).body.supplierGstin).toBe(TN_GSTIN)
    expect((await make(off).expect(201)).body.supplierGstin).toBeNull()
  })

  it('a studio with tax on can make one invoice without GST; its setting stays on', async () => {
    const inv = (await make(on, { taxEnabled: false }).expect(201)).body
    expect(inv.supplierGstin).toBeNull()
    expect(await saved(on)).toEqual({ gstin: TN_GSTIN, taxEnabled: null })
    // The next one, made without the switch, follows the setting again.
    expect((await make(on).expect(201)).body.supplierGstin).toBe(TN_GSTIN)
  })

  it('a studio with tax off but a GSTIN on file can make one invoice with GST; its setting stays off', async () => {
    const inv = (await make(off, { taxEnabled: true }).expect(201)).body
    expect(inv.supplierGstin).toBe(TN_GSTIN)
    expect(await saved(off)).toEqual({ gstin: TN_GSTIN, taxEnabled: false })
    expect((await make(off).expect(201)).body.supplierGstin).toBeNull()
  })

  it('without a GSTIN, GST cannot be charged: refused with a message, nothing is made, the studio is not changed', async () => {
    const before = await prisma.invoice.count({ where: { studioId: none.studioId } })
    const res = await make(none, { taxEnabled: true }).expect(400)
    expect(res.body.error.fields.taxEnabled).toMatch(/GSTIN/)
    expect(await prisma.invoice.count({ where: { studioId: none.studioId } })).toBe(before)
    expect(await saved(none)).toEqual({ gstin: null, taxEnabled: null })
    // "No GST" on a studio with no GSTIN is fine.
    expect((await make(none, { taxEnabled: false }).expect(201)).body.supplierGstin).toBeNull()
  })

  it('the totals do not depend on the switch (the tax calculation is untouched), and the switch must be true or false', async () => {
    const a = (await make(on, { taxEnabled: true }).expect(201)).body
    const b = (await make(on, { taxEnabled: false }).expect(201)).body
    expect(a).toMatchObject({ subtotalPaise: b.subtotalPaise, cgstPaise: b.cgstPaise, sgstPaise: b.sgstPaise, igstPaise: b.igstPaise, totalPaise: b.totalPaise })
    expect(a.totalPaise).toBe(11_800_000)
    await make(on, { taxEnabled: 'yes' }).expect(400)
  })

  it('invoices already made are never changed by making another with the switch', async () => {
    const first = (await make(on).expect(201)).body
    const before = await row(first.id)
    await make(on, { taxEnabled: false }).expect(201)
    await make(off, { taxEnabled: true }).expect(201)
    expect(await row(first.id)).toEqual(before)
  })
})
