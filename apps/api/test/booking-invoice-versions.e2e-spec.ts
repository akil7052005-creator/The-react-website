import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// Editing a booking's order price or advance makes a new invoice version; the earlier invoice is never changed.

describe('Booking invoice versions', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let booking: { id: string }
  let first: { id: string; number: string }
  const details = { customerName: 'Divya', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 100000, advance: 20000 }
  const save = async (patch: object, id = booking.id) => (await A.agent.patch(`/api/v1/bookings/${id}`).send({ ...details, ...patch }).expect(200)).body
  const invoice = async (id: string) => (await A.agent.get(`/api/v1/invoices/${id}`).expect(200)).body
  const current = async () => (await A.agent.get('/api/v1/booking-invoices').query({ ids: booking.id }).expect(200)).body[0]
  const count = () => prisma.invoice.count({ where: { studioId: A.studioId } })
  /** What the invoice record holds; "replaced by", the version list and the event details come from elsewhere. */
  const content = ({ replacedBy: _r, versions: _v, studio: _s, occasion: _o, ...rest }: Record<string, unknown>) => rest

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    await setStudioState(prisma, A.studioId, '33')
    booking = (await A.agent.post('/api/v1/bookings').send(details).expect(201)).body
    first = (await A.agent.post('/api/v1/booking-invoices').send({ bookingId: booking.id, description: 'Wedding photography', issueDate: isoDaysFromToday(0), amount: 100000, gstRate: 18, priceIncludesGst: true, received: 20000, placeOfSupply: '33', dueDate: isoDaysFromToday(15) }).expect(201)).body
  })
  afterAll(async () => {
    await app?.close()
  })

  it('editing anything else makes no new invoice', async () => {
    const saved = await save({ location: 'Mahal Hall', customerName: 'Divya M', eventDate: isoDaysFromToday(31) })
    expect(saved.newInvoice).toBeNull()
    expect(await count()).toBe(1)
  })

  it('a new advance makes the next number; the first stays as it was', async () => {
    const before = await invoice(first.id)
    const saved = await save({ advance: 30000 })
    expect(saved.newInvoice.number).not.toBe(first.number)
    expect(Number(saved.newInvoice.number.slice(-4))).toBe(Number(first.number.slice(-4)) + 1)
    const next = await invoice(saved.newInvoice.id)
    expect(next).toMatchObject({ totalPaise: 10_000_000, amountPaidPaise: 3_000_000, balancePaise: 7_000_000, replacedBy: null })
    expect(next.payments.reduce((s: number, p: { amountPaise: number }) => s + p.amountPaise, 0)).toBe(3_000_000)
    expect(next.versions.map((v: { number: string }) => v.number)).toEqual([saved.newInvoice.number, first.number])
    const old = await invoice(first.id)
    expect(content(old)).toEqual(content(before))
    expect(old.replacedBy.number).toBe(saved.newInvoice.number)
    expect((await current()).invoiceId).toBe(saved.newInvoice.id)
  })

  it('money is counted once, and the earlier version takes no payments', async () => {
    const summary = (await A.agent.get('/api/v1/invoices/summary').expect(200)).body
    expect(summary).toMatchObject({ outstandingPaise: 7_000_000, collectedPaise: 3_000_000 })
    await A.agent.post(`/api/v1/invoices/${first.id}/payments`).send({ amount: 100, method: 'UPI', paidOn: isoDaysFromToday(0) }).expect(409)
  })

  it('a new order price too; money recorded in Billing is carried over', async () => {
    const latest = await current()
    await A.agent.post(`/api/v1/invoices/${latest.invoiceId}/payments`).send({ amount: 5000, method: 'CASH', paidOn: isoDaysFromToday(0), reference: 'Counter' }).expect(201)
    const saved = await save({ advance: 30000, orderPrice: 120000 })
    const next = await invoice(saved.newInvoice.id)
    expect(next).toMatchObject({ totalPaise: 12_000_000, amountPaidPaise: 3_500_000, balancePaise: 8_500_000 })
    expect(next.payments.map((p: { reference: string }) => p.reference).sort()).toEqual(['Counter', 'Received with the booking'])
    expect(next.versions).toHaveLength(3)
    // Saving again without changes makes nothing.
    expect((await save({ advance: 30000, orderPrice: 120000 })).newInvoice).toBeNull()
    expect(await count()).toBe(3)
  })

  it('a booking without an invoice gets none', async () => {
    const other = (await A.agent.post('/api/v1/bookings').send({ ...details, phone: '98400 99999' }).expect(201)).body
    expect((await save({ phone: '98400 99999', orderPrice: 150000 }, other.id)).newInvoice).toBeNull()
    expect(await count()).toBe(3)
  })
})
