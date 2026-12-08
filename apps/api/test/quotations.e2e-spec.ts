import './quotations-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { restoreQuotationsFlag } from './quotations-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Quotations with QUOTATIONS_ENABLED on (quotations-off.e2e-spec.ts checks it off).

interface Q {
  id: string
  title: string
  token: string
  pricePaise: number
  finalPricePaise: number
  discountType: string
  discountValue: number
  active: boolean
  services: { id: string; label: string }[]
  items: { id: string; label: string }[]
  responseCount: number
  contact: Record<string, string | null>
}

describe('Quotations', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let q: Q
  const pub = () => request(app.getHttpServer())
  const customer = (over: Record<string, unknown> = {}) => ({
    name: 'Divya Raman',
    phone: '98402 55555',
    event: 'Wedding',
    location: 'Chennai',
    eventDate: isoDaysFromToday(40),
    endDate: isoDaysFromToday(41),
    serviceIds: [q.services[0].id, q.services[2].id],
    ...over,
  })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app, { studioName: 'Golden Hour Studio' })
    B = await signup(app)
    await prisma.studio.update({ where: { id: A.studioId }, data: { phone: '+919840011111', website: 'https://goldenhour.studio' } })
  })
  afterAll(async () => {
    restoreQuotationsFlag()
    await app?.close()
  })

  it('is on in /auth/me; defaults come from Studio details', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.quotations).toBe(true)
    const d = (await A.agent.get('/api/v1/quotations/defaults').expect(200)).body
    expect(d.studioName).toBe('Golden Hour Studio')
    expect(d.contact).toMatchObject({ role: 'Owner', phone: '+919840011111', website: 'https://goldenhour.studio' })
    expect(d.contact.name).toBeTruthy()
  })

  it('creates a quotation: required fields, offer calculation, an unguessable link', async () => {
    await A.agent.post('/api/v1/quotations').send({ title: '', services: [], price: 0 }).expect(400)
    await A.agent.post('/api/v1/quotations').send({ title: 'X', services: [{ label: 'A' }], price: 1000, discountType: 'AMOUNT', discountValue: 1000 }).expect(400)
    q = (
      await A.agent
        .post('/api/v1/quotations')
        .send({
          title: 'Photography and videography',
          services: [{ label: 'Traditional photography' }, { label: 'Traditional videography' }, { label: 'Candid photography' }, { label: 'Drone' }],
          items: [{ label: '1 album (40 sheets)' }, { label: 'Full HD video' }],
          price: 90000,
          offerText: 'Book before 31 December',
          discountType: 'PERCENT',
          discountValue: 10,
          contactName: 'Karthik',
          contactRole: 'Owner',
          contactPhone: '98400 22222',
        })
        .expect(201)
    ).body
    expect(q).toMatchObject({ pricePaise: 9_000_000, finalPricePaise: 8_100_000, discountType: 'PERCENT', discountValue: 10, active: true, responseCount: 0 })
    expect(q.services.map((s) => s.label)).toEqual(['Traditional photography', 'Traditional videography', 'Candid photography', 'Drone'])
    expect(q.token).toMatch(/^[A-Za-z0-9_-]{22,}$/)
    expect(q.contact).toMatchObject({ name: 'Karthik', phone: '+919840022222' })
    expect((await A.agent.get('/api/v1/quotations').expect(200)).body).toHaveLength(1)
  })

  it('studio isolation: another studio can’t see, edit, duplicate or delete it', async () => {
    expect((await B.agent.get('/api/v1/quotations').expect(200)).body).toEqual([])
    await B.agent.get(`/api/v1/quotations/${q.id}`).expect(404)
    await B.agent.put(`/api/v1/quotations/${q.id}`).send({ title: 'Mine', services: [{ label: 'A' }], price: 1 }).expect(404)
    await B.agent.post(`/api/v1/quotations/${q.id}/duplicate`).expect(404)
    await B.agent.patch(`/api/v1/quotations/${q.id}/active`).send({ active: false }).expect(404)
    await B.agent.delete(`/api/v1/quotations/${q.id}`).expect(404)
  })

  it('the public link shows the quotation, nothing more; a bad token is a 404', async () => {
    const p = (await pub().get(`/api/v1/public/q/${q.token}`).expect(200)).body
    expect(p).toMatchObject({ available: true, studioName: 'Golden Hour Studio', title: 'Photography and videography', pricePaise: 9_000_000, finalPricePaise: 8_100_000, discountLabel: '10% off', offerText: 'Book before 31 December' })
    expect(p.items).toEqual(['1 album (40 sheets)', 'Full HD video'])
    expect(p.contact).toMatchObject({ name: 'Karthik', role: 'Owner', phone: '+919840022222' })
    expect(JSON.stringify(p)).not.toContain(A.studioId)
    expect(JSON.stringify(p)).not.toContain(q.id)
    await pub().get('/api/v1/public/q/short').expect(404)
    await pub().get('/api/v1/public/q/AAAAAAAAAAAAAAAAAAAAAAAA').expect(404)
  })

  it('public form validation: required fields, phone, services from this quotation, end date', async () => {
    const r = await pub().post(`/api/v1/public/q/${q.token}/responses`).send({ name: '', phone: '123', event: '', location: '', eventDate: '', serviceIds: [] }).expect(400)
    expect(Object.keys(r.body.error.fields ?? {})).toEqual(expect.arrayContaining(['name', 'phone', 'event', 'location', 'eventDate', 'serviceIds']))
    const end = await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ endDate: isoDaysFromToday(39) })).expect(400)
    expect(end.body.error.fields.endDate).toBe('End date must be on or after the event date')
    const other = (await B.agent.post('/api/v1/quotations').send({ title: 'B', services: [{ label: 'Other' }], price: 1000 }).expect(201)).body
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ serviceIds: [other.services[0].id] })).expect(400)
    expect(await prisma.quotationResponse.count()).toBe(0)
  })

  it('a response is saved with the chosen services and the offer price; the studio is notified', async () => {
    const r = (await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ name: '<b>Divya</b> Raman' })).expect(201)).body
    expect(r).toEqual({ ok: true, message: 'Thank you! Golden Hour Studio will contact you soon.' })
    const list = (await A.agent.get('/api/v1/quotation-responses').expect(200)).body
    expect(list.meta.total).toBe(1)
    expect(list.data[0]).toMatchObject({
      name: '<b>Divya</b> Raman',
      phone: '+919840255555',
      event: 'Wedding',
      location: 'Chennai',
      endDate: isoDaysFromToday(41),
      services: ['Traditional photography', 'Candid photography'],
      items: ['1 album (40 sheets)', 'Full HD video'],
      finalPricePaise: 8_100_000,
      status: 'NEW',
      bookingId: null,
      quotationTitle: 'Photography and videography',
    })
    const n = await prisma.notification.findFirst({ where: { studioId: A.studioId, type: 'LEAD_RECEIVED' } })
    expect(n).toMatchObject({ title: 'New quotation response', body: 'from <b>Divya</b> Raman (Wedding)', link: '/booking-quotation/quotation?tab=responses' })
    expect((await A.agent.get('/api/v1/quotations').expect(200)).body[0].responseCount).toBe(1)
    // Another studio sees none of it.
    expect((await B.agent.get('/api/v1/quotation-responses').expect(200)).body.meta.total).toBe(0)
    await B.agent.get(`/api/v1/quotation-responses/${list.data[0].id}`).expect(404)
  })

  it('submissions are limited per phone and per IP', async () => {
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer()).expect(201)
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer()).expect(201)
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer()).expect(429) // 3 from this phone this hour
    for (let i = 0; i < 7; i++) await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ phone: `97000 0000${i}` })).expect(201)
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ phone: '96000 00009' })).expect(429) // 10 from this IP this hour
    // Keep only the first response for the rest of the tests.
    const first = await prisma.quotationResponse.findFirstOrThrow({ orderBy: { createdAt: 'asc' } })
    await prisma.quotationResponse.deleteMany({ where: { id: { not: first.id } } })
  })

  it('search for Add booking: name or phone, this studio only, at least 2 characters', async () => {
    expect((await A.agent.get('/api/v1/quotation-responses/search?q=d').expect(200)).body).toEqual([])
    const byName = (await A.agent.get('/api/v1/quotation-responses/search?q=divya').expect(200)).body
    expect(byName).toHaveLength(1)
    expect(byName[0]).toMatchObject({ name: '<b>Divya</b> Raman', phone: '+919840255555', event: 'Wedding', location: 'Chennai', finalPricePaise: 8_100_000 })
    expect((await A.agent.get('/api/v1/quotation-responses/search?q=402 55').expect(200)).body).toHaveLength(1)
    expect((await B.agent.get('/api/v1/quotation-responses/search?q=divya').expect(200)).body).toEqual([])
  })

  it('filters: status, quotation, dates, search; status New ↔ Contacted', async () => {
    const id = (await prisma.quotationResponse.findFirstOrThrow()).id
    const get = async (qs: string) => (await A.agent.get(`/api/v1/quotation-responses?${qs}`).expect(200)).body.meta.total
    expect(await get('status=NEW')).toBe(1)
    expect(await get('status=BOOKED')).toBe(0)
    expect(await get(`quotationId=${q.id}`)).toBe(1)
    expect(await get(`from=${isoDaysFromToday(1)}`)).toBe(0)
    expect(await get(`from=${isoDaysFromToday(0)}&to=${isoDaysFromToday(0)}`)).toBe(1)
    expect(await get('q=raman')).toBe(1)
    expect(await get('q=nobody')).toBe(0)
    await A.agent.get('/api/v1/quotation-responses?limit=7').expect(400)
    expect((await A.agent.patch(`/api/v1/quotation-responses/${id}/status`).send({ status: 'CONTACTED' }).expect(200)).body.status).toBe('CONTACTED')
    await A.agent.patch(`/api/v1/quotation-responses/${id}/status`).send({ status: 'BOOKED' }).expect(400)
    await B.agent.patch(`/api/v1/quotation-responses/${id}/status`).send({ status: 'NEW' }).expect(404)
  })

  it('a booking saved from a response is linked; the response becomes Booked and leaves the suggestions', async () => {
    const r = await prisma.quotationResponse.findFirstOrThrow()
    // Add booking saves exactly as before (no new fields on the booking form).
    const booking = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Divya Raman', phone: '9840255555', eventName: 'Wedding', eventDate: isoDaysFromToday(40), orderPrice: 81000, advance: 0 }).expect(201)).body
    const bBooking = (await B.agent.post('/api/v1/bookings').send({ customerName: 'X', phone: '9840099999', eventName: 'Wedding', eventDate: isoDaysFromToday(40), orderPrice: 1000, advance: 0 }).expect(201)).body
    await A.agent.post(`/api/v1/quotation-responses/${r.id}/link`).send({ bookingId: bBooking.id }).expect(404) // another studio's booking
    await B.agent.post(`/api/v1/quotation-responses/${r.id}/link`).send({ bookingId: bBooking.id }).expect(404) // another studio's response
    const linked = (await A.agent.post(`/api/v1/quotation-responses/${r.id}/link`).send({ bookingId: booking.id }).expect(200)).body
    expect(linked).toMatchObject({ status: 'BOOKED', bookingId: booking.id })
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).quotationResponseId).toBe(r.id)
    expect((await A.agent.get('/api/v1/quotation-responses/search?q=divya').expect(200)).body).toEqual([])
    await A.agent.patch(`/api/v1/quotation-responses/${r.id}/status`).send({ status: 'NEW' }).expect(409)
    // Linking again to the same booking is fine; to another one is refused.
    await A.agent.post(`/api/v1/quotation-responses/${r.id}/link`).send({ bookingId: booking.id }).expect(200)
    const other = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Y', phone: '9840088888', eventName: 'Reception', eventDate: isoDaysFromToday(50), orderPrice: 1000, advance: 0 }).expect(201)).body
    await A.agent.post(`/api/v1/quotation-responses/${r.id}/link`).send({ bookingId: other.id }).expect(409)
    // The booking itself reads as before.
    expect((await A.agent.get(`/api/v1/bookings/${booking.id}`).expect(200)).body).toMatchObject({ customerName: 'Divya Raman', orderPricePaise: 8_100_000 })
  })

  it('edit keeps row ids; duplicate gets a new link; Active off shows “no longer available”', async () => {
    const services = [q.services[1], q.services[0], { label: 'Album design' }]
    const edited = (await A.agent.put(`/api/v1/quotations/${q.id}`).send({ title: 'Wedding package', services, items: [], price: 100000, discountType: 'AMOUNT', discountValue: 5000 }).expect(200)).body
    expect(edited.services.map((s: { label: string }) => s.label)).toEqual(['Traditional videography', 'Traditional photography', 'Album design'])
    expect(edited.services[0].id).toBe(q.services[1].id)
    expect(edited).toMatchObject({ items: [], finalPricePaise: 9_500_000, discountValue: 500_000 })
    // Earlier responses keep the services as they were.
    expect((await A.agent.get('/api/v1/quotation-responses').expect(200)).body.data[0].services).toEqual(['Traditional photography', 'Candid photography'])

    const copy = (await A.agent.post(`/api/v1/quotations/${q.id}/duplicate`).expect(201)).body
    expect(copy).toMatchObject({ title: 'Wedding package (copy)', responseCount: 0, finalPricePaise: 9_500_000 })
    expect(copy.token).not.toBe(q.token)

    await A.agent.patch(`/api/v1/quotations/${q.id}/active`).send({ active: false }).expect(200)
    expect((await pub().get(`/api/v1/public/q/${q.token}`).expect(200)).body).toEqual({ available: false, studioName: 'Golden Hour Studio' })
    await pub().post(`/api/v1/public/q/${q.token}/responses`).send(customer({ phone: '95000 11111', serviceIds: [edited.services[0].id] })).expect(409)
  })

  it('delete: the link stops working, responses stay; deleting a response asks nothing of the booking', async () => {
    await A.agent.delete(`/api/v1/quotations/${q.id}`).expect(204)
    await pub().get(`/api/v1/public/q/${q.token}`).expect(404)
    const list = (await A.agent.get('/api/v1/quotation-responses').expect(200)).body
    expect(list.meta.total).toBe(1)
    await A.agent.delete(`/api/v1/quotation-responses/${list.data[0].id}`).expect(204)
    expect((await A.agent.get('/api/v1/quotation-responses').expect(200)).body.meta.total).toBe(0)
    expect(await prisma.booking.count({ where: { studioId: A.studioId, deletedAt: null } })).toBe(2)
  })
})
