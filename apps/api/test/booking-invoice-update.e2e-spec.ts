import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// "Update" on a booking's invoice: a payment received later is added to Payments received and makes the next
// invoice number; the earlier invoice is never changed. The booking's own balance moves with it.

describe('Booking invoice: Update (a payment received later)', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let booking: { id: string }
  let first: { id: string; number: string }
  const today = isoDaysFromToday(0)
  const details = { customerName: 'Meena', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 100000, advance: 20000 }
  const form = (extra: object = {}) => ({ bookingId: booking.id, description: 'Wedding photography', issueDate: today, amount: 100000, gstRate: 18, priceIncludesGst: true, received: 20000, placeOfSupply: '33', dueDate: isoDaysFromToday(15), ...extra })
  const update = (body: object, id = booking.id, who = A) => who.agent.post(`/api/v1/booking-invoices/${id}/payments`).send(body)
  const pay = (amount: number, method = 'UPI', paidOn = today) => ({ amount, method, paidOn })
  const invoice = async (id: string) => (await A.agent.get(`/api/v1/invoices/${id}`).expect(200)).body
  const latest = async () => (await A.agent.get('/api/v1/booking-invoices').query({ ids: booking.id }).expect(200)).body[0]
  const seq = (number: string) => Number(number.slice(-4))
  /** What the invoice record holds; "replaced by" and the version list change as newer ones are made. */
  const content = ({ replacedBy: _r, versions: _v, studio: _s, occasion: _o, ...rest }: Record<string, unknown>) => rest
  const paise = (n: number) => n * 100

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await setStudioState(prisma, A.studioId, '33')
    booking = (await A.agent.post('/api/v1/bookings').send(details).expect(201)).body
  })
  afterAll(async () => {
    await app?.close()
  })

  it('a booking with no invoice has nothing to update', async () => {
    const r = await update(pay(5000)).expect(409)
    expect(r.body.error.message).toMatch(/no invoice yet/i)
    expect(await prisma.invoice.count({ where: { studioId: A.studioId } })).toBe(0)
    expect(await latest()).toBeUndefined()
  })

  it('Create makes the first invoice, with the advance already paid', async () => {
    first = (await A.agent.post('/api/v1/booking-invoices').send(form()).expect(201)).body
    expect(first.number).toMatch(/^INV-\d{4}-0001$/)
    expect(await invoice(first.id)).toMatchObject({ totalPaise: paise(100000), amountPaidPaise: paise(20000), balancePaise: paise(80000) })
    expect((await latest()).invoiceId).toBe(first.id)
  })

  it('Update adds the payment, works the totals out again and makes the next number; the first is untouched', async () => {
    const before = await invoice(first.id)
    const next = (await update(pay(30000, 'CASH')).expect(201)).body
    expect(seq(next.number)).toBe(seq(first.number) + 1)
    expect(next).toMatchObject({ totalPaise: paise(100000), amountPaidPaise: paise(50000), balancePaise: paise(50000), status: 'PENDING', replacedBy: null })
    // The history: every payment so far, not one lump figure.
    expect(next.payments.map((p: { amountPaise: number; method: string }) => [p.amountPaise, p.method]).sort()).toEqual([
      [paise(20000), 'UPI'],
      [paise(30000), 'CASH'],
    ])
    expect(next.items).toHaveLength(1)
    expect(next.versions.map((v: { number: string }) => v.number)).toEqual([next.number, first.number])

    // The first invoice is exactly as it was, and can still be opened.
    const old = await invoice(first.id)
    expect(content(old)).toEqual(content(before))
    expect(old).toMatchObject({ amountPaidPaise: paise(20000), balancePaise: paise(80000) })
    expect(old.payments).toHaveLength(1)
    expect(old.replacedBy).toMatchObject({ id: next.id, number: next.number })
    // View opens the latest.
    expect((await latest()).invoiceId).toBe(next.id)
    expect((await latest()).number).toBe(next.number)
  })

  it('the booking’s own paid amount and balance move with it', async () => {
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })
    expect(b.paidPaise).toBe(paise(50000))
    const rows = await prisma.bookingPayment.findMany({ where: { bookingId: booking.id }, orderBy: { amountPaise: 'asc' } })
    expect(rows.map((r) => [r.amountPaise, r.isAdvance])).toEqual([
      [paise(20000), true],
      [paise(30000), false],
    ])
  })

  it('numbers keep counting up across several updates; each one adds a line and the old ones stay', async () => {
    const one = seq((await latest()).number)
    const second = (await update(pay(10000, 'BANK_TRANSFER', isoDaysFromToday(-2))).expect(201)).body
    const third = (await update(pay(5000, 'UPI')).expect(201)).body
    expect([seq(second.number), seq(third.number)]).toEqual([one + 1, one + 2])
    expect(third).toMatchObject({ amountPaidPaise: paise(65000), balancePaise: paise(35000) })
    expect(third.payments).toHaveLength(4)
    // Payments are listed by the date they were received.
    expect(third.payments.map((p: { paidOn: string }) => p.paidOn)).toEqual([...third.payments.map((p: { paidOn: string }) => p.paidOn)].sort())
    expect(third.versions.map((v: { number: string }) => seq(v.number))).toEqual([one + 2, one + 1, one, 1])
    // Every earlier version still opens, with its own figures.
    expect((await invoice(second.id)).amountPaidPaise).toBe(paise(60000))
    expect((await invoice(first.id)).amountPaidPaise).toBe(paise(20000))
    expect((await latest()).invoiceId).toBe(third.id)
  })

  it('refuses a wrong payment and changes nothing', async () => {
    const n = await prisma.invoice.count({ where: { studioId: A.studioId } })
    const more = await update(pay(35001)).expect(400)
    expect(more.body.error.fields.amount).toMatch(/balance due/i)
    await update(pay(0)).expect(400)
    await update({ amount: 100, method: 'UPI', paidOn: isoDaysFromToday(3) }).expect(400)
    await update({ amount: 100, method: 'BARTER', paidOn: today }).expect(400)
    await update({ amount: 100, paidOn: today }).expect(400)
    await update(pay(100), '3b241101-e2bb-4255-8caf-4136c566a962').expect(404)
    await update(pay(100), 'not-an-id').expect(400)
    expect(await prisma.invoice.count({ where: { studioId: A.studioId } })).toBe(n)
  })

  it('another studio cannot update this booking', async () => {
    await update(pay(100), booking.id, B).expect(404)
    expect((await latest()).amountPaid ?? (await latest()).number).toBeTruthy()
  })

  it('money is counted once in Billing: only the newest version', async () => {
    const summary = (await A.agent.get('/api/v1/invoices/summary').expect(200)).body
    expect(summary).toMatchObject({ outstandingPaise: paise(35000), collectedPaise: paise(65000) })
  })

  it('the last payment makes it paid; nothing more can be added', async () => {
    const last = (await update(pay(35000, 'CHEQUE')).expect(201)).body
    expect(last).toMatchObject({ status: 'PAID', balancePaise: 0, amountPaidPaise: paise(100000) })
    const r = await update(pay(1)).expect(409)
    expect(r.body.error.message).toMatch(/fully paid/i)
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).paidPaise).toBe(paise(100000))
    expect((await latest()).status).toBe('PAID')
  })

  it('a booking edited afterwards still works with the payments recorded here', async () => {
    const saved = (await A.agent.patch(`/api/v1/bookings/${booking.id}`).send({ ...details, advance: 20000, orderPrice: 120000 }).expect(200)).body
    expect(saved.newInvoice).toBeTruthy()
    const next = await invoice(saved.newInvoice.id)
    expect(next).toMatchObject({ totalPaise: paise(120000), amountPaidPaise: paise(100000), balancePaise: paise(20000) })
    // The five payments made here are still listed (the advance is the booking's own entry).
    expect(next.payments.reduce((s: number, p: { amountPaise: number }) => s + p.amountPaise, 0)).toBe(paise(100000))
    await update(pay(20000)).expect(201)
  })

  it('with GST added on top of the price, the invoice can be paid in full and the booking is never over-paid', async () => {
    const other = (await A.agent.post('/api/v1/bookings').send({ ...details, phone: '98400 77777', advance: 0 }).expect(201)).body
    const inv = (await A.agent.post('/api/v1/booking-invoices').send(form({ bookingId: other.id, priceIncludesGst: false, received: undefined })).expect(201)).body
    expect(inv.totalPaise).toBe(paise(118000))
    const paid = (await update(pay(118000), other.id).expect(201)).body
    expect(paid).toMatchObject({ status: 'PAID', balancePaise: 0 })
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: other.id } })
    expect(b.paidPaise).toBe(paise(100000))
    // The booking can still be saved (its payments are not more than its price).
    await A.agent.patch(`/api/v1/bookings/${other.id}`).send({ ...details, phone: '98400 77777', advance: 0 }).expect(200)
  })
})
