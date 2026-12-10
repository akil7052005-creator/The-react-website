import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// The Reports page's numbers. It only reads: they must agree with Billing and Expenses.

describe('Reports', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let booking: { id: string }
  let plain: { id: string }
  let event: { id: string }
  const today = isoDaysFromToday(0)
  const old = isoDaysFromToday(-400)
  const paise = (rupees: number) => rupees * 100
  const get = async (path: string, query: object = {}, who = A) => (await who.agent.get(`/api/v1${path}`).query(query).expect(200)).body

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await setStudioState(prisma, A.studioId, '33')

    // Meena's wedding: a booking, its invoice (₹20,000 received), then ₹30,000 more (a second invoice version).
    const details = { customerName: 'Meena', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(3), orderPrice: 100000, advance: 20000 }
    booking = (await A.agent.post('/api/v1/bookings').send(details).expect(201)).body
    await A.agent
      .post('/api/v1/booking-invoices')
      .send({ bookingId: booking.id, description: 'Photography', issueDate: today, amount: 100000, gstRate: 18, priceIncludesGst: true, received: 20000, placeOfSupply: '33', dueDate: isoDaysFromToday(15) })
      .expect(201)
    await A.agent.post(`/api/v1/booking-invoices/${booking.id}/payments`).send({ amount: 30000, method: 'CASH', paidOn: today }).expect(201)
    // A booking with no invoice and nothing spent on it.
    plain = (await A.agent.post('/api/v1/bookings').send({ ...details, customerName: 'Ravi', phone: '98400 22222', eventName: 'Birthday', advance: 0 }).expect(201)).body

    // Expenses: one for the wedding today, one long ago for an event that is not a booking.
    const meena = (await prisma.client.findFirstOrThrow({ where: { studioId: A.studioId } })).id
    const other = (await A.agent.post('/api/v1/clients').send({ name: 'Priya', phone: '98400 33333', city: 'Chennai' }).expect(201)).body
    event = (await A.agent.post('/api/v1/events').send({ clientId: other.id, title: 'Reception', type: 'WEDDING', date: today, venue: 'Hall', city: 'Chennai' }).expect(201)).body
    await prisma.event.update({ where: { id: event.id }, data: { date: new Date(`${old}T00:00:00Z`) } })
    const cats = await get('/expenses/categories')
    const cat = (name: string) => cats.find((c: { name: string }) => c.name === name).id
    const entry = (extra: object) => A.agent.post('/api/v1/expenses/entries').send({ customerId: meena, eventId: '', date: today, paymentMode: 'UPI', status: 'PAID', items: [], ...extra }).expect(201)
    await entry({ items: [{ categoryId: cat('Travel'), amount: 3000 }, { categoryId: cat('Food'), amount: 2000 }] })
    await entry({ status: 'PENDING', items: [{ categoryId: cat('Travel'), amount: 1000 }] })
    await entry({ customerId: other.id, eventId: event.id, date: old, items: [{ categoryId: cat('Food'), amount: 700 }] })

    // Two quotation enquiries; one became the wedding booking.
    const quotation = await prisma.quotation.create({ data: { studioId: A.studioId, title: 'Wedding', pricePaise: paise(100000), token: 'reports-test-token' } })
    const response = { studioId: A.studioId, quotationId: quotation.id, phone: '+919840012345', event: 'Wedding', eventDate: new Date(), location: 'Hall', finalPricePaise: paise(100000), submitIp: '1.1.1.1' }
    await prisma.quotationResponse.create({ data: { ...response, name: 'Meena', status: 'BOOKED', bookingId: booking.id } })
    await prisma.quotationResponse.create({ data: { ...response, name: 'Someone else' } })
  })
  afterAll(async () => {
    await app?.close()
  })

  it('over all time, the numbers are the Billing page’s and the Expenses page’s', async () => {
    const r = await get('/reports/overview')
    const billing = await get('/invoices/summary')
    expect(r.revenue).toEqual({ collectedPaise: billing.collectedPaise, outstandingPaise: billing.outstandingPaise, overduePaise: billing.overduePaise })
    // The two versions of the wedding's invoice are one sale.
    expect(r.revenue).toEqual({ collectedPaise: paise(50000), outstandingPaise: paise(50000), overduePaise: 0 })
    const spent = await get('/expenses/summary')
    expect(r.expenses).toEqual({ totalPaise: spent.totalPaise, paidPaise: spent.paidPaise, pendingPaise: spent.pendingPaise })
    expect(r.profitPaise).toBe(paise(50000 - 6700))
    expect(r.quotations).toEqual({ total: 2, booked: 1 })
    expect(r.bookings).toBe(2)
    expect(r.byCategory.map((c: { name: string; totalPaise: number; pendingPaise: number }) => [c.name, c.totalPaise, c.pendingPaise])).toEqual([
      ['Travel', paise(4000), paise(1000)],
      ['Food', paise(2700), 0],
    ])
    expect(r.byCustomer.map((c: { name: string; totalPaise: number; paidPaise: number }) => [c.name, c.totalPaise, c.paidPaise])).toEqual([
      ['Meena', paise(6000), paise(5000)],
      ['Priya', paise(700), paise(700)],
    ])
    // The chart adds up to the cards.
    expect(r.trend.reduce((t: number, s: { revenuePaise: number }) => t + s.revenuePaise, 0)).toBe(r.revenue.collectedPaise)
    expect(r.trend.reduce((t: number, s: { expensePaise: number }) => t + s.expensePaise, 0)).toBe(r.expenses.totalPaise)
  })

  it('a period counts only its own money', async () => {
    const r = await get('/reports/overview', { from: old, to: old })
    expect(r.revenue).toEqual({ collectedPaise: 0, outstandingPaise: 0, overduePaise: 0 })
    expect(r.expenses.totalPaise).toBe(paise(700))
    expect(r.profitPaise).toBe(paise(-700))
    expect([r.bookings, r.quotations.total, r.step, r.trend.length]).toEqual([0, 0, 'day', 1])
    expect(r.jobs.map((j: { kind: string; name: string }) => [j.kind, j.name])).toEqual([['event', 'Reception']])
    await A.agent.get('/api/v1/reports/overview').query({ from: 'yesterday' }).expect(400)
  })

  it('lists bookings and events with their own money', async () => {
    const r = await get('/reports/overview')
    const rows = Object.fromEntries(r.jobs.map((j: { name: string }) => [j.name, j]))
    expect(rows.Wedding).toMatchObject({ kind: 'booking', collectedPaise: paise(50000), outstandingPaise: paise(50000), expensePaise: paise(6000), profitPaise: paise(44000), invoiceCount: 1 })
    expect(rows.Birthday).toMatchObject({ collectedPaise: 0, expensePaise: 0, invoiceCount: 0 })
    expect(rows.Reception).toMatchObject({ kind: 'event', expensePaise: paise(700), profitPaise: paise(-700) })
  })

  it('opens one booking with every invoice, the older version marked', async () => {
    const d = await get(`/reports/bookings/${booking.id}`)
    expect(d).toMatchObject({ collectedPaise: paise(50000), expensePaise: paise(6000), expensePaidPaise: paise(5000), expensePendingPaise: paise(1000) })
    expect(d.invoices).toHaveLength(2)
    const [current, earlier] = [d.invoices.find((i: { replacedBy: string | null }) => !i.replacedBy), d.invoices.find((i: { replacedBy: string | null }) => i.replacedBy)]
    expect(current).toMatchObject({ amountPaise: paise(100000), paidPaise: paise(50000), status: 'PENDING', issueDate: today })
    expect(earlier).toMatchObject({ paidPaise: paise(20000), replacedBy: current.number })
    expect((await get(`/reports/bookings/${plain.id}`)).invoices).toEqual([])
    expect((await get(`/reports/events/${event.id}`)).expensePaise).toBe(paise(700))
  })

  it('never shows another studio’s money', async () => {
    const r = await get('/reports/overview', {}, B)
    expect([r.revenue.collectedPaise, r.expenses.totalPaise, r.bookings, r.quotations.total, r.jobs.length, r.byCustomer.length]).toEqual([0, 0, 0, 0, 0, 0])
    await B.agent.get(`/api/v1/reports/bookings/${booking.id}`).expect(404)
    await B.agent.get(`/api/v1/reports/events/${event.id}`).expect(404)
  })
})
