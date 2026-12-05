import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// Sending an invoice with its PDF attached: the preview text, the added line, and that sending without
// the attachment is exactly as before.

describe('Invoice send with the PDF attached', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let id: string
  const url = (path: string) => `/api/v1/invoices/${id}/${path}`
  const credits = async () => (await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).creditBalance

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 5 } })
    await setStudioState(prisma, A.studioId, '33')
    const booking = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Divya', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), location: 'Mahal Hall, Madurai', orderPrice: 100000, advance: 20000 }).expect(201)).body
    id = (await A.agent.post('/api/v1/booking-invoices').send({ bookingId: booking.id, description: 'Wedding photography', issueDate: isoDaysFromToday(0), amount: 100000, gstRate: 18, priceIncludesGst: true, placeOfSupply: '33', dueDate: isoDaysFromToday(15) }).expect(201)).body.id
  })
  afterAll(async () => {
    await app?.close()
  })

  it('a booking’s invoice says which event, when and where', async () => {
    const d = (await A.agent.get(`/api/v1/invoices/${id}`).expect(200)).body
    expect(d.occasion).toEqual({ name: 'Wedding', date: isoDaysFromToday(30), endDate: null, location: 'Mahal Hall, Madurai' })
  })

  it('the preview has the message with the attachment line and costs nothing', async () => {
    const p = (await A.agent.get(url('send-preview')).expect(200)).body
    expect(p.body).toContain('Balance due')
    expect(p.body.endsWith('Please check the attached invoice PDF.')).toBe(true)
    expect(p.creditCost).toBe(1)
    expect(await credits()).toBe(5)
    expect(await prisma.whatsAppMessage.count()).toBe(0)
    await B.agent.get(url('send-preview')).expect(404)
  })

  it('sending with the PDF logs that text and charges 1 credit; without it the message is as before', async () => {
    const r = (await A.agent.post(url('send')).send({ attached: true }).expect(200)).body
    expect(r.message.body.endsWith('Please check the attached invoice PDF.')).toBe(true)
    expect(decodeURIComponent(r.waLink)).toContain('Please check the attached invoice PDF.')
    expect(r.creditBalance).toBe(4)
    const plain = (await A.agent.post(url('send')).expect(200)).body
    expect(plain.message.body).not.toContain('attached')
    expect(plain.creditBalance).toBe(3)
    await B.agent.post(url('send')).send({ attached: true }).expect(404)
  })
})
