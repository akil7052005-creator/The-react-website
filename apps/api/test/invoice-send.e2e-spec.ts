import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, isoDaysFromToday, resetDb, setStudioState, signup, type SignedUp } from './helpers'

// Sending an invoice as an image: the short line for each way it travels, and that sending without one is
// exactly as before.

describe('Invoice send with the invoice image', () => {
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

  it('the preview is the short line that goes with the shared image, and costs nothing', async () => {
    const p = (await A.agent.get(url('send-preview')).expect(200)).body
    expect(p.body).toMatch(/^Hi Divya, here is your invoice INV-[\w-]+ from .+\.$/)
    expect(p.creditCost).toBe(1)
    expect(await credits()).toBe(5)
    expect(await prisma.whatsAppMessage.count()).toBe(0)
    await B.agent.get(url('send-preview')).expect(404)
  })

  it('a computer’s chat gets the paste hint and never claims an attachment; without delivery it is as before', async () => {
    const r = (await A.agent.post(url('send')).send({ delivery: 'copy' }).expect(200)).body
    expect(r.message.body).toBe('Invoice image copied — paste it here (Ctrl+V), or send the downloaded file.')
    expect(decodeURIComponent(r.waLink)).not.toMatch(/attached/i)
    expect(r.creditBalance).toBe(4)
    const plain = (await A.agent.post(url('send')).expect(200)).body
    expect(plain.message.body).toContain('Balance due')
    expect(plain.message.body).not.toContain('attached')
    expect(plain.creditBalance).toBe(3)
    await B.agent.post(url('send')).send({ delivery: 'share' }).expect(404)
  })
})
