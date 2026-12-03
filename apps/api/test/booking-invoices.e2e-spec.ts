import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// Invoice from a booking (the bookings table's Invoice column): an ordinary GST invoice, filled from the booking.

describe('Invoice from a booking', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  const url = '/api/v1/booking-invoices'
  const booking = async (customerName: string, phone: string, orderPrice = 100000, advance = 10000) =>
    (await A.agent.post('/api/v1/bookings').send({ customerName, phone, eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice, advance }).expect(201)).body as { id: string }
  const body = (bookingId: string, over: Record<string, unknown> = {}) => ({
    bookingId,
    issueDate: isoDaysFromToday(0),
    dueDate: isoDaysFromToday(15),
    placeOfSupply: '33',
    description: 'Photography services – Wedding',
    amount: 100000,
    gstRate: 18,
    priceIncludesGst: true,
    ...over,
  })
  const linked = async (id: string) => (await A.agent.get(`${url}?ids=${id}`).expect(200)).body as { bookingId: string; invoiceId: string; number: string; status: string }[]
  const invoices = () => prisma.invoice.count({ where: { studioId: A.studioId } })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
  })
  afterAll(async () => {
    await app?.close()
  })

  it('needs the studio’s state, like Billing → Create invoice; nothing is made without it', async () => {
    const b = await booking('Priya Raman', '98400 11111')
    const r = await A.agent.post(url).send(body(b.id)).expect(400)
    expect(r.body.error.message).toContain('Add your studio')
    expect(await invoices()).toBe(0)
    expect(await prisma.client.count({ where: { studioId: A.studioId } })).toBe(0)
    await setStudioState(prisma, A.studioId, '33')
  })

  let first: { id: string; number: string }
  let firstBooking: string
  it('a price that includes GST: the total is the booking’s price; the customer is added to clients; the booking shows the invoice', async () => {
    const b = await booking('Divya Menon', '98400 22222')
    firstBooking = b.id
    expect(await linked(b.id)).toEqual([])
    const inv = (await A.agent.post(url).send(body(b.id, { notes: 'UPI: studio@upi' })).expect(201)).body
    first = inv
    expect(inv).toMatchObject({ totalPaise: 10_000_000, subtotalPaise: 8_474_576, cgstPaise: 762_712, sgstPaise: 762_712, igstPaise: 0, amountPaidPaise: 0, status: 'PENDING', notes: 'UPI: studio@upi' })
    expect(inv.client).toMatchObject({ name: 'Divya Menon' })
    expect(await prisma.client.findFirstOrThrow({ where: { id: inv.client.id } })).toMatchObject({ phone: '+919840022222', studioId: A.studioId })
    expect(await linked(b.id)).toEqual([{ bookingId: b.id, invoiceId: inv.id, number: inv.number, status: 'PENDING' }])
    // It is an ordinary invoice: in Billing, with its line.
    const detail = (await A.agent.get(`/api/v1/invoices/${inv.id}`).expect(200)).body
    expect(detail.items).toEqual([expect.objectContaining({ description: 'Photography services – Wedding', sac: '998386', qty: 1, gstRate: 18 })])
    expect(((await A.agent.get('/api/v1/invoices').expect(200)).body.data as { number: string }[]).map((x) => x.number)).toContain(inv.number)
  })

  it('one invoice per booking; after cancelling it another can be made', async () => {
    const dup = await A.agent.post(url).send(body(firstBooking)).expect(409)
    expect(dup.body.error.message).toContain(first.number)
    expect(await invoices()).toBe(1)
    await A.agent.post(`/api/v1/invoices/${first.id}/cancel`).expect(200)
    expect(await linked(firstBooking)).toEqual([])
    const again = (await A.agent.post(url).send(body(firstBooking, { priceIncludesGst: false })).expect(201)).body
    expect(again).toMatchObject({ totalPaise: 11_800_000, subtotalPaise: 10_000_000 })
    expect(again.client.id).toBe(((await A.agent.get(`/api/v1/invoices/${first.id}`).expect(200)).body as { client: { id: string } }).client.id)
    expect((await linked(firstBooking))[0].invoiceId).toBe(again.id)
  })

  it('another state is IGST; no GST charges nothing on top', async () => {
    const b = await booking('Meera', '98400 33333')
    const inter = (await A.agent.post(url).send(body(b.id, { placeOfSupply: '32' })).expect(201)).body
    expect(inter).toMatchObject({ totalPaise: 10_000_000, cgstPaise: 0, sgstPaise: 0, supplyType: 'INTER' })
    expect(inter.igstPaise).toBe(10_000_000 - inter.subtotalPaise)
    const c = await booking('Kavya', '98400 44444', 50000, 0)
    const none = (await A.agent.post(url).send(body(c.id, { amount: 50000, gstRate: 0 })).expect(201)).body
    expect(none).toMatchObject({ totalPaise: 5_000_000, subtotalPaise: 5_000_000, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 })
  })

  it('what was already received is recorded, so the balance is right; more than the total is refused', async () => {
    const b = await booking('Anand', '98400 55555')
    const before = await invoices()
    const over = await A.agent.post(url).send(body(b.id, { received: 100001 })).expect(400)
    expect(over.body.error.fields.received).toBeDefined()
    expect(await invoices()).toBe(before)
    const part = (await A.agent.post(url).send(body(b.id, { received: 10000, receivedMethod: 'CASH' })).expect(201)).body
    expect(part).toMatchObject({ totalPaise: 10_000_000, amountPaidPaise: 1_000_000, balancePaise: 9_000_000, status: 'PENDING' })
    expect((await A.agent.get(`/api/v1/invoices/${part.id}`).expect(200)).body.payments).toEqual([expect.objectContaining({ amountPaise: 1_000_000, method: 'CASH', reference: 'Received with the booking' })])
    // The booking's own payments are not touched.
    expect((await A.agent.get(`/api/v1/bookings/${b.id}`).expect(200)).body).toMatchObject({ paidPaise: 1_000_000, duePaise: 9_000_000 })
    const c = await booking('Banu', '98400 66666')
    expect((await A.agent.post(url).send(body(c.id, { received: 100000 })).expect(201)).body).toMatchObject({ status: 'PAID', balancePaise: 0 })
  })

  it('two clicks at once make one invoice', async () => {
    const b = await booking('Chitra', '98400 77777')
    const before = await invoices()
    const both = await Promise.all([A.agent.post(url).send(body(b.id)), A.agent.post(url).send(body(b.id))])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await invoices()).toBe(before + 1)
    expect(await prisma.bookingInvoice.count({ where: { bookingId: b.id } })).toBe(1)
    // The numbers stay without gaps.
    const numbers = (await prisma.invoice.findMany({ where: { studioId: A.studioId }, orderBy: { number: 'asc' }, select: { number: true } })).map((i) => Number(i.number.match(/(\d+)$/)![1]))
    expect(numbers).toEqual(numbers.map((_, i) => numbers[0] + i))
  })

  it('studio isolation and sign-in', async () => {
    await setStudioState(prisma, B.studioId, '33')
    await B.agent.post(url).send(body(firstBooking)).expect(404)
    expect((await B.agent.get(`${url}?ids=${firstBooking}`).expect(200)).body).toEqual([])
    await A.agent.get(`${url}?ids=not-a-uuid`).expect(400)
    expect((await A.agent.get(url).expect(200)).body).toEqual([])
    await request(app.getHttpServer()).get(`${url}?ids=${firstBooking}`).expect(401)
    await request(app.getHttpServer()).post(url).send(body(firstBooking)).expect(401)
  })

  it('deleting the booking keeps its invoice in Billing', async () => {
    const [link] = await linked(firstBooking)
    await A.agent.delete(`/api/v1/bookings/${firstBooking}`).expect(204)
    await A.agent.get(`/api/v1/invoices/${link.invoiceId}`).expect(200)
    await A.agent.post(url).send(body(firstBooking)).expect(404)
  })
})
