import './cq-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { restoreCqFlag } from './cq-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Customer quotations with CUSTOMER_QUOTATIONS_ENABLED on (customer-quotations-off.e2e-spec.ts checks it
// off). The app draws the image in the browser; here a plain JPEG stands in for it.

jest.setTimeout(120_000)

interface Cq {
  id: string
  number: string
  status: string
  currentVersion: number
  finalPricePaise: number
  offerActive: boolean
  changedSinceVersion: boolean
  bookingId: string | null
  descriptions: { id: string; label: string; quantity: number; icon: string }[]
  versions: { version: number; imageUrl: string; pdfUrl: string }[]
}

describe('Customer quotations', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let q: Cq
  const pub = () => request(app.getHttpServer())
  const body = (over: Record<string, unknown> = {}) => ({
    customerName: 'Divya Raman',
    phone: '98402 55555',
    event: 'Wedding',
    eventDate: isoDaysFromToday(60),
    endDate: isoDaysFromToday(61),
    location: 'Chennai',
    title: 'Photography and videography',
    descriptions: [
      { label: 'Traditional photography', quantity: 1 },
      { label: 'Candid photography', quantity: 2 },
      { label: 'Drone', quantity: 1, icon: 'drone' },
    ],
    items: [{ label: '1 album (40 sheets)' }, { label: 'Full HD video' }],
    price: 60000,
    discountType: 'PERCENT',
    discountValue: 10,
    offerValidTill: isoDaysFromToday(30),
    offerText: 'Early booking',
    contactName: 'Karthik',
    contactRole: 'Owner',
    contactPhone: '98400 22222',
    ...over,
  })
  const jpegSize = async (buf: Buffer) => sharp(buf).metadata()
  const jpeg = (width = 2160, height = 3000) => sharp({ create: { width, height, channels: 3, background: { r: 240, g: 244, b: 248 } } }).jpeg({ quality: 90 }).toBuffer()
  const binary = (res: unknown, cb: (e: Error | null, b: Buffer) => void) => {
    const chunks: Buffer[] = []
    ;(res as NodeJS.ReadableStream).on('data', (c: Buffer) => chunks.push(c))
    ;(res as NodeJS.ReadableStream).on('end', () => cb(null, Buffer.concat(chunks)))
  }
  /** What the app does on Generate: draws what /render says, then sends the JPEG with its hash. */
  const generate = async (id: string, image?: Buffer) => {
    const info = (await A.agent.get(`/api/v1/customer-quotations/${id}/render`).expect(200)).body
    return A.agent
      .post(`/api/v1/customer-quotations/${id}/generate`)
      .field('hash', info.hash)
      .attach('image', image ?? (await jpeg()), { filename: 'q.jpg', contentType: 'image/jpeg' })
  }
  const generateOk = async (id: string) => {
    const r = await generate(id)
    expect(r.status).toBe(200)
    return r.body
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app, { studioName: 'Nakshathra Studio' })
    B = await signup(app, { studioName: 'Pixels' })
  })
  afterAll(async () => {
    restoreCqFlag()
    await app?.close()
  })

  it('is on in /auth/me; defaults and branding come from Studio details', async () => {
    const features = (await A.agent.get('/api/v1/auth/me').expect(200)).body.features
    expect(features.customerQuotations).toBe(true)
    // Hiding My quotations needs Quotations on too (off in this file).
    expect(features.enquiryFormsUiHidden).toBeUndefined()
    const d = (await A.agent.get('/api/v1/customer-quotations/defaults').expect(200)).body
    expect(d).toMatchObject({ studioName: 'Nakshathra Studio', hasLogo: false, branding: { brandColour: '#0C447C', tagline: null } })
    await A.agent.put('/api/v1/customer-quotations/branding').send({ brandColour: 'blue' }).expect(400)
    const b = (await A.agent.put('/api/v1/customer-quotations/branding').send({ tagline: '  Capturing   your special moments… ', brandColour: '#7a1f3d', contactName: 'Karthik', contactRole: 'Founder' }).expect(200)).body
    expect(b).toEqual({ tagline: 'Capturing your special moments…', brandColour: '#7A1F3D', contactName: 'Karthik', contactRole: 'Founder' })
    expect((await A.agent.get('/api/v1/customer-quotations/defaults').expect(200)).body.contact).toMatchObject({ name: 'Karthik', role: 'Founder' })
    // Another studio's branding is its own.
    expect((await B.agent.get('/api/v1/customer-quotations/branding').expect(200)).body.brandColour).toBe('#0C447C')
  })

  it('validates and numbers per studio: NS-0001, NS-0002…; another studio starts at 0001', async () => {
    const bad = await A.agent.post('/api/v1/customer-quotations').send({ customerName: '', phone: '1', descriptions: [], price: 0 }).expect(400)
    expect(Object.keys(bad.body.error.fields)).toEqual(expect.arrayContaining(['customerName', 'phone', 'event', 'eventDate', 'location', 'title', 'descriptions', 'price']))
    await A.agent.post('/api/v1/customer-quotations').send(body({ endDate: isoDaysFromToday(59) })).expect(400)
    await A.agent.post('/api/v1/customer-quotations').send(body({ discountType: 'AMOUNT', discountValue: 60000 })).expect(400)
    q = (await A.agent.post('/api/v1/customer-quotations').send(body()).expect(201)).body
    expect(q).toMatchObject({ number: 'NS-0001', status: 'DRAFT', currentVersion: 0, finalPricePaise: 5_400_000, offerActive: true, versions: [] })
    expect(q.descriptions.map((d) => d.icon)).toEqual(['camera', 'aperture', 'drone'])
    const second = (await A.agent.post('/api/v1/customer-quotations').send(body({ customerName: 'Meera' })).expect(201)).body
    expect(second.number).toBe('NS-0002')
    await A.agent.delete(`/api/v1/customer-quotations/${second.id}`).expect(204)
    // Deleted numbers are not reused.
    expect((await A.agent.post(`/api/v1/customer-quotations/${q.id}/duplicate`).expect(201)).body.number).toBe('NS-0003')
    expect((await B.agent.post('/api/v1/customer-quotations').send(body()).expect(201)).body.number).toBe('PI-0001')
  })

  it('studio isolation: another studio can’t read, change, render, link or delete it', async () => {
    await B.agent.get(`/api/v1/customer-quotations/${q.id}`).expect(404)
    await B.agent.put(`/api/v1/customer-quotations/${q.id}`).send(body()).expect(404)
    await B.agent.get(`/api/v1/customer-quotations/${q.id}/render`).expect(404)
    await B.agent.post(`/api/v1/customer-quotations/${q.id}/generate`).field('hash', 'a'.repeat(64)).attach('image', await jpeg(), 'q.jpg').expect(404)
    await B.agent.patch(`/api/v1/customer-quotations/${q.id}/status`).send({ status: 'ACCEPTED' }).expect(404)
    await B.agent.delete(`/api/v1/customer-quotations/${q.id}`).expect(404)
    const list = (await B.agent.get('/api/v1/customer-quotations').expect(200)).body
    expect(list.data.map((x: { number: string }) => x.number)).toEqual(['PI-0001'])
  })

  it('Preview: what the image of the unsaved form shows (Tamil too); nothing stored', async () => {
    const d = (await A.agent.post('/api/v1/customer-quotations/preview').send(body({ customerName: 'தமிழ் செல்வி' })).expect(200)).body
    expect(d).toMatchObject({
      studioName: 'Nakshathra Studio',
      tagline: 'Capturing your special moments…',
      brandColour: '#7A1F3D',
      logoDataUri: null,
      customerName: 'தமிழ் செல்வி',
      phone: '+91 98402 55555',
      // TOTAL is what the customer pays; the small box has the original amount, "10% off applied" and the studio's text once.
      totalLabel: '₹54,000/-',
      offer: { headline: 'Original amount: ₹60,000', applied: '10% off applied', detail: 'Early booking' },
      items: ['1 album (40 sheets)', 'Full HD video'],
      contact: { name: 'Karthik', role: 'Owner', phone: '+91 98400 22222' },
    })
    expect(d.descriptions.map((x: { icon: string }) => x.icon)).toEqual(['camera', 'aperture', 'drone'])
    await A.agent.post('/api/v1/customer-quotations/preview').send(body({ price: 0 })).expect(400)
    expect(await prisma.customerQuotationVersion.count()).toBe(0)
  })

  it('Generate: version 1 (JPEG + A4 PDF) through short-lived signed links; same data → same version', async () => {
    expect((await A.agent.get(`/api/v1/customer-quotations/${q.id}/render`).expect(200)).body).toMatchObject({ version: null, data: { customerName: 'Divya Raman' } })
    // Not a JPEG, too small, or drawn from older data: refused.
    expect((await generate(q.id, Buffer.from('<svg/>'))).status).toBe(400)
    expect((await generate(q.id, await jpeg(200, 200))).status).toBe(400)
    await A.agent.post(`/api/v1/customer-quotations/${q.id}/generate`).field('hash', 'b'.repeat(64)).attach('image', await jpeg(), 'q.jpg').expect(409)
    q = await generateOk(q.id)
    expect(q.currentVersion).toBe(1)
    expect(q.versions).toHaveLength(1)
    const v = q.versions[0]
    expect(v.imageUrl).toMatch(/^\/api\/v1\/public\/cq-files\//)
    const img = await pub().get(v.imageUrl).buffer(true).parse(binary).expect(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    expect((await jpegSize(img.body as Buffer)).width).toBe(2160)
    const pdf = await pub().get(`${v.pdfUrl}?download=1`).buffer(true).parse(binary).expect(200)
    expect(pdf.headers['content-type']).toBe('application/pdf')
    expect(pdf.headers['content-disposition']).toMatch(/^attachment; filename="NS-0001-Divya-Raman\.pdf"/)
    const pdfBytes = pdf.body as Buffer
    expect(pdfBytes.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdfBytes.includes('/DCTDecode')).toBe(true)
    expect(pdfBytes.includes('/MediaBox [0 0 595.28 841.89]')).toBe(true)
    expect(pdfBytes.subarray(-6).toString()).toBe('%%EOF\n')
    // Tampered link: nothing. A character in the middle of the signature is changed: the very last one of a base64url signature
    // only partly counts (its last two bits are ignored), so changing that one is sometimes not a change at all.
    await pub().get(v.imageUrl.replace(/.(.)$/, (m) => (m[0] === 'A' ? 'B' : 'A') + m[1])).expect(404)
    // The snapshot of what was shown is kept.
    const ver = await prisma.customerQuotationVersion.findFirstOrThrow({ where: { quotationId: q.id } })
    expect(ver.dataSnapshot).toMatchObject({ customerName: 'Divya Raman', totalLabel: '₹54,000/-', design: 2, offer: { headline: 'Original amount: ₹60,000', applied: '10% off applied' }, tagline: 'Capturing your special moments…', brandColour: '#7A1F3D', logo: null })
    // Nothing changed: /render names version 1, and Generate keeps it (no new version).
    expect((await A.agent.get(`/api/v1/customer-quotations/${q.id}/render`).expect(200)).body.version).toBe(1)
    expect((await generate(q.id)).body.currentVersion).toBe(1)
    expect(await prisma.customerQuotationVersion.count({ where: { quotationId: q.id } })).toBe(1)
  })

  it('Sent is set when the studio sends/downloads; Accepted/Declined are set by hand', async () => {
    const d = (await A.agent.get('/api/v1/customer-quotations?q=draft').expect(200)).body
    expect(d.meta.total).toBe(0)
    expect((await A.agent.post(`/api/v1/customer-quotations/${q.id}/sent`).expect(200)).body.status).toBe('SENT')
    expect((await A.agent.get('/api/v1/customer-quotations?status=SENT').expect(200)).body.data.map((x: { id: string }) => x.id)).toEqual([q.id])
    expect((await A.agent.patch(`/api/v1/customer-quotations/${q.id}/status`).send({ status: 'DECLINED' }).expect(200)).body.status).toBe('DECLINED')
    await A.agent.patch(`/api/v1/customer-quotations/${q.id}/status`).send({ status: 'SENT' }).expect(400)
  })

  it('editing a sent quotation makes version 2; version 1 is still there', async () => {
    const saved = (await A.agent.put(`/api/v1/customer-quotations/${q.id}`).send(body({ price: 70000, items: [], descriptions: q.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity, icon: d.icon })) })).expect(200)).body
    expect(saved).toMatchObject({ currentVersion: 1, changedSinceVersion: true })
    const edited = await generateOk(q.id)
    expect(edited).toMatchObject({ currentVersion: 2, changedSinceVersion: false })
    expect(edited.versions.map((v: { version: number }) => v.version)).toEqual([2, 1])
    expect(edited.descriptions[0].id).toBe(q.descriptions[0].id)
    await pub().get(edited.versions[1].imageUrl).expect(200)
    const snaps = await prisma.customerQuotationVersion.findMany({ where: { quotationId: q.id }, orderBy: { version: 'asc' } })
    expect((snaps[0].dataSnapshot as { totalLabel: string }).totalLabel).toBe('₹54,000/-')
    expect((snaps[1].dataSnapshot as { totalLabel: string; items: string[] }).totalLabel).toBe('₹63,000/-')
    expect((snaps[1].dataSnapshot as { items: string[] }).items).toEqual([])
  })

  it('an expired offer is not shown and the full price is used', async () => {
    const e = (await A.agent.post('/api/v1/customer-quotations').send(body({ offerValidTill: isoDaysFromToday(-1) })).expect(201)).body
    expect(e).toMatchObject({ offerActive: false, finalPricePaise: 6_000_000 })
    const g = await generateOk(e.id)
    const snap = await prisma.customerQuotationVersion.findFirstOrThrow({ where: { quotationId: g.id } })
    expect(snap.dataSnapshot).toMatchObject({ offer: null, totalLabel: '₹60,000/-' })
    // Text saved before the bracket rule is cleaned in the image: "( 40 sheets )" → "(40 sheets)".
    await prisma.customerQuotationItem.updateMany({ where: { quotationId: e.id, kind: 'deliverable', position: 0 }, data: { label: '1 album  ( 40 sheets )' } })
    expect((await A.agent.get(`/api/v1/customer-quotations/${e.id}/render`).expect(200)).body.data.items[0]).toBe('1 album (40 sheets)')
  })

  it('Accepted → Create booking: the saved booking is linked (and can’t then be declined)', async () => {
    await A.agent.patch(`/api/v1/customer-quotations/${q.id}/status`).send({ status: 'ACCEPTED' }).expect(200)
    const booking = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Divya Raman', phone: '9840255555', eventName: 'Wedding', eventDate: isoDaysFromToday(60), orderPrice: 63000, advance: 0 }).expect(201)).body
    const other = (await B.agent.post('/api/v1/bookings').send({ customerName: 'X', phone: '9840099999', eventName: 'Wedding', eventDate: isoDaysFromToday(60), orderPrice: 1000, advance: 0 }).expect(201)).body
    await A.agent.post(`/api/v1/customer-quotations/${q.id}/link`).send({ bookingId: other.id }).expect(404)
    const linked = (await A.agent.post(`/api/v1/customer-quotations/${q.id}/link`).send({ bookingId: booking.id }).expect(200)).body
    expect(linked).toMatchObject({ bookingId: booking.id, status: 'ACCEPTED' })
    await A.agent.patch(`/api/v1/customer-quotations/${q.id}/status`).send({ status: 'DECLINED' }).expect(409)
    // The booking reads as before.
    expect((await A.agent.get(`/api/v1/bookings/${booking.id}`).expect(200)).body.orderPricePaise).toBe(6_300_000)
  })

  it('list: search by name, phone or number; dates; pagination sizes', async () => {
    const get = async (qs: string) => (await A.agent.get(`/api/v1/customer-quotations?${qs}`).expect(200)).body.meta.total
    expect(await get('q=divya')).toBe(3)
    expect(await get('q=NS-0001')).toBe(1)
    expect(await get('q=402 55')).toBe(3)
    expect(await get(`from=${isoDaysFromToday(1)}`)).toBe(0)
    await A.agent.get('/api/v1/customer-quotations?limit=7').expect(400)
  })

  it('suggest: customers by name, phone or number (not deleted); for Add booking only Draft / Sent / Accepted without a booking', async () => {
    const numbers = async (query: Record<string, string>, agent = A.agent) => ((await agent.get('/api/v1/customer-quotations/suggest').query(query).expect(200)).body as { number: string }[]).map((x) => x.number).sort()
    // NS-0001 (Accepted, linked to a booking), NS-0003 (its copy, Draft), NS-0004 (expired offer, Draft); NS-0002 was deleted.
    expect(await numbers({ q: 'divya' })).toEqual(['NS-0001', 'NS-0003', 'NS-0004'])
    expect(await numbers({ q: '40255' })).toEqual(['NS-0001', 'NS-0003', 'NS-0004'])
    expect(await numbers({ q: 'divya', forBooking: '1' })).toEqual(['NS-0003', 'NS-0004'])
    const copy = (await A.agent.get('/api/v1/customer-quotations/suggest').query({ q: 'NS-0003' }).expect(200)).body[0]
    await A.agent.patch(`/api/v1/customer-quotations/${copy.id}/status`).send({ status: 'DECLINED' }).expect(200)
    expect(await numbers({ q: 'divya', forBooking: '1' })).toEqual(['NS-0004'])
    // The final price (the expired offer is not applied), the event and dates for Add booking.
    const s = (await A.agent.get('/api/v1/customer-quotations/suggest').query({ q: 'NS-0004', forBooking: '1' }).expect(200)).body[0]
    expect(s).toMatchObject({ customerName: 'Divya Raman', phone: '+919840255555', event: 'Wedding', location: 'Chennai', eventDate: isoDaysFromToday(60), endDate: isoDaysFromToday(61), finalPricePaise: 6_000_000, status: 'DRAFT', bookingId: null })
    // Another studio sees only its own; too short a search is refused.
    expect(await numbers({ q: 'divya' }, B.agent)).toEqual(['PI-0001'])
    await A.agent.get('/api/v1/customer-quotations/suggest').query({ q: 'd' }).expect(400)
  })

  it('delete is soft: gone from the list, files no longer listed', async () => {
    await A.agent.delete(`/api/v1/customer-quotations/${q.id}`).expect(204)
    await A.agent.get(`/api/v1/customer-quotations/${q.id}`).expect(404)
    expect(await prisma.customerQuotation.count({ where: { id: q.id, deletedAt: { not: null } } })).toBe(1)
  })
})
