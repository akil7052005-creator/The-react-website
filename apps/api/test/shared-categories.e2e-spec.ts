import './shared-categories-flag-on'
import './team-flag-on'
import './cq-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { restoreCqFlag } from './cq-flag'
import { restoreSharedCategoriesFlag } from './shared-categories-flag'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Shared categories with SHARED_CATEGORIES_ENABLED on (shared-categories-off.e2e-spec.ts checks it off):
// one list per studio for Customer quotations and Assign team, and saved records that never change.

interface Cat {
  id: string
  name: string
  roleName: string
  serviceName: string | null
  isDefault: boolean
  isRoleOnly: boolean
  isCaptain: boolean
}
const DEFAULTS = ['Captain', 'Traditional photographer', 'Traditional videographer', 'Candid photographer', 'Candid videographer']
const pairs = (l: Cat[]) => l.map((c) => `${c.serviceName ?? '-'}|${c.roleName}`)
interface Msg {
  id: string
  kind: string
  toName: string
  phone: string
  message: string
  status: string
}
interface Member {
  name: string
  category: string | null
}

describe('Shared categories', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  const url = '/api/v1/categories'
  const list = async (who: SignedUp = A) => (await who.agent.get(url).expect(200)).body as Cat[]
  const names = async (who: SignedUp = A) => (await list(who)).map((c) => c.name)
  const cat = async (name: string, who: SignedUp = A) => (await list(who)).find((c) => c.name === name)!
  const team = (body: Record<string, unknown>) => ({ notify: true, members: [], ...body })
  const captain = { name: 'Karthik', phone: '98400 22222' }
  const booking = async (customerName: string, phone: string) =>
    (await A.agent.post('/api/v1/bookings').send({ customerName, phone, eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, advance: 20000 }).expect(201)).body as { id: string }
  const members = (t: { members: Member[] }) => t.members.map((m) => `${m.name}:${m.category}`)

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
  })
  afterAll(async () => {
    restoreSharedCategoriesFlag()
    restoreTeamFlag()
    restoreCqFlag()
    await app?.close()
  })

  it('is on in /auth/me; a studio starts with Captain and four service / role pairs; each studio has its own list', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features.sharedCategories).toBe(true)
    const first = await list()
    expect(pairs(first)).toEqual([
      '-|Captain',
      'Traditional photography|Traditional photographer',
      'Traditional videography|Traditional videographer',
      'Candid photography|Candid photographer',
      'Candid videography|Candid videographer',
    ])
    expect(first[0]).toEqual({ id: expect.any(String), name: 'Captain', roleName: 'Captain', serviceName: null, isDefault: true, isRoleOnly: true, isCaptain: true })
    expect(first[1]).toMatchObject({ name: 'Traditional photographer', isDefault: true, isRoleOnly: false, isCaptain: false })
    await list() // asking again makes nothing new
    expect(await prisma.studioCategory.count({ where: { studioId: A.studioId } })).toBe(5)
    expect(await names(B)).toEqual(DEFAULTS)
    expect(first.map((c) => c.id)).not.toContain((await cat('Captain', B)).id)
  })

  it('starts from what a studio already had in Assign team, with the same ids, once', async () => {
    const C = await signup(app)
    const before = (await C.agent.get('/api/v1/team-categories').expect(200)).body as { id: string; name: string }[]
    const drone = (await C.agent.post('/api/v1/team-categories').send({ name: 'Drone operator' }).expect(201)).body as { id: string }
    const shared = await list(C)
    expect(shared.map((c) => c.name)).toEqual([...DEFAULTS, 'Drone operator'])
    expect(shared.find((c) => c.name === 'Drone operator')).toMatchObject({ id: drone.id, serviceName: null, isRoleOnly: true, isDefault: false })
    expect(shared.find((c) => c.name === 'Traditional photographer')!.id).toBe(before.find((c) => c.name === 'Traditional photographer')!.id)
    expect(await prisma.studioCategory.count({ where: { studioId: C.studioId } })).toBe(6)
    // The Assign team list that was there before is not touched.
    expect(((await C.agent.get('/api/v1/team-categories').expect(200)).body as { name: string }[]).map((c) => c.name)).toEqual(['Traditional photographer', 'Candid photographer', 'Drone operator'])
  })

  it('brings a list made before service names up to date once, keeping ids and without reviving a deleted default', async () => {
    const D = await signup(app)
    const old = (name: string, extra: Record<string, unknown> = {}) => prisma.studioCategory.create({ data: { studioId: D.studioId, name, nameKey: name.toLowerCase(), ...extra } })
    const cap = await old('Captain', { isDefault: true, role: 'CAPTAIN' })
    const trad = await old('Traditional photographer', { isDefault: true }) // "Candid photographer" was deleted
    await old('Drone operator')
    await old('Maternity photographer')
    const shared = await list(D)
    expect(pairs(shared)).toEqual([
      '-|Captain',
      'Traditional photography|Traditional photographer',
      'Traditional videography|Traditional videographer',
      'Candid videography|Candid videographer',
      '-|Drone operator',
      'Maternity photography|Maternity photographer',
    ])
    expect(shared.map((c) => c.id)).toEqual(expect.arrayContaining([cap.id, trad.id]))
    const videographer = await cat('Candid videographer', D)
    await D.agent.delete(`${url}/${videographer.id}`).expect(200)
    expect(await names(D)).not.toContain('Candid videographer') // not added again
  })

  it('Add from a quotation (service + role) or Assign team (role only); unique in any case; it is in the list at once', async () => {
    const pre = (await A.agent.post(url).send({ serviceName: '  Pre wedding   photography ' }).expect(201)).body as Cat
    expect(pre).toMatchObject({ serviceName: 'Pre wedding photography', roleName: 'Pre wedding photographer', isRoleOnly: false })
    const edited = (await A.agent.post(url).send({ serviceName: 'Drone', roleName: 'Drone pilot' }).expect(201)).body as Cat
    expect(edited).toMatchObject({ serviceName: 'Drone', roleName: 'Drone pilot' })
    const roleOnly = (await A.agent.post(url).send({ roleName: 'Drone operator' }).expect(201)).body as Cat
    expect(roleOnly).toMatchObject({ serviceName: null, isRoleOnly: true })
    expect((await A.agent.post(url).send({ serviceName: 'PRE WEDDING PHOTOGRAPHY', roleName: 'Other' }).expect(409)).body.error.fields.serviceName).toBe('This category already exists')
    expect((await A.agent.post(url).send({ name: 'DRONE operator' }).expect(409)).body.error.fields.name).toBe('This category already exists')
    await A.agent.post(url).send({ name: 'captain' }).expect(409)
    await A.agent.post(url).send({ name: '   ' }).expect(400)
    await A.agent.post(url).send({ name: 'x'.repeat(41) }).expect(400)
    await A.agent.post(url).send({ serviceName: 'x'.repeat(41), roleName: 'ok' }).expect(400)
    expect(await names()).toEqual([...DEFAULTS, 'Pre wedding photographer', 'Drone pilot', 'Drone operator'])
    expect(await names(B)).toEqual(DEFAULTS)
    await B.agent.post(url).send({ name: 'Drone operator' }).expect(201) // another studio can use the same name
    // Tidy up for the tests below.
    await A.agent.delete(`${url}/${pre.id}`).expect(200)
    await A.agent.delete(`${url}/${edited.id}`).expect(200)
  })

  it('Rename: the live name changes; case-only changes work; a taken name is refused; Captain can’t be renamed; another studio gets a 404', async () => {
    const drone = await cat('Drone operator')
    expect((await A.agent.patch(`${url}/${drone.id}`).send({ name: 'Drone pilot' }).expect(200)).body).toMatchObject({ id: drone.id, name: 'Drone pilot' })
    expect((await A.agent.patch(`${url}/${drone.id}`).send({ name: 'DRONE PILOT' }).expect(200)).body.name).toBe('DRONE PILOT')
    await A.agent.patch(`${url}/${drone.id}`).send({ name: 'candid  photographer' }).expect(409)
    await A.agent.patch(`${url}/${drone.id}`).send({ serviceName: 'candid photography', roleName: 'Drone pilot' }).expect(409)
    await A.agent.patch(`${url}/${drone.id}`).send({ name: '' }).expect(400)
    const cap = await cat('Captain')
    const blocked = await A.agent.patch(`${url}/${cap.id}`).send({ name: 'Lead' }).expect(409)
    expect(blocked.body.error.message).toBe('Captain is the required role in Assign team, so it can’t be renamed.')
    await B.agent.patch(`${url}/${drone.id}`).send({ name: 'Hacked' }).expect(404)
    await A.agent.patch(`${url}/not-a-uuid`).send({ name: 'x' }).expect(400)
    expect(await names()).toEqual([...DEFAULTS, 'DRONE PILOT'])
    await A.agent.patch(`${url}/${drone.id}`).send({ name: 'Drone operator' }).expect(200)
  })

  it('Delete: gone from the list for good (a deleted default is not made again); Captain can’t be deleted; another studio gets a 404', async () => {
    const cap = await cat('Captain')
    const blocked = await A.agent.delete(`${url}/${cap.id}`).expect(409)
    expect(blocked.body.error.message).toBe('Captain is the required role in Assign team, so it can’t be deleted.')
    expect(await names()).toContain('Captain')

    const spare = (await A.agent.post(url).send({ name: 'Album designer' }).expect(201)).body as Cat
    await B.agent.delete(`${url}/${spare.id}`).expect(404)
    const after = (await A.agent.delete(`${url}/${spare.id}`).expect(200)).body as Cat[]
    expect(after.map((c) => c.name)).not.toContain('Album designer')
    await A.agent.delete(`${url}/${spare.id}`).expect(404)

    const candid = await cat('Candid photographer')
    await A.agent.delete(`${url}/${candid.id}`).expect(200)
    const left = ['Captain', 'Traditional photographer', 'Traditional videographer', 'Candid videographer', 'Drone operator']
    expect(await names()).toEqual(left)
    expect(await names()).toEqual(left) // not brought back
    // The name is free again.
    const back = (await A.agent.post(url).send({ serviceName: 'Candid photography' }).expect(201)).body as Cat
    expect(back.id).not.toBe(candid.id)
    expect(await names()).toEqual([...left, 'Candid photographer'])
    await A.agent.delete(`${url}/not-a-uuid`).expect(400)
  })

  it('Assign team uses this list (Captain too, for a second captain); unknown or another studio’s ids are refused', async () => {
    const b = await booking('Priya Raman', '98400 11111')
    const url2 = `/api/v1/bookings/${b.id}/team`
    const cap = await cat('Captain')
    const bCat = await cat('Traditional photographer', B)
    const bad = await A.agent.post(url2).send(team({ captain, members: [{ categoryId: '00000000-0000-4000-8000-000000000000', name: 'Suresh', phone: '98400 33333' }] })).expect(400)
    expect(JSON.stringify(bad.body)).toContain('Choose one of your categories')
    await A.agent.post(url2).send(team({ captain, members: [{ categoryId: bCat.id, name: 'Suresh', phone: '98400 33333' }] })).expect(400)
    await A.agent.get(url2).expect(404) // nothing was saved
    // The categories made in the shared list work, and so does one Assign team only knew before.
    const drone = await cat('Drone operator')
    // The Captain's name and phone are still required.
    const noCaptain = await A.agent.post(url2).send(team({ captain: { name: '', phone: '' }, members: [{ categoryId: cap.id, name: 'Meena', phone: '98400 66666' }] })).expect(400)
    expect(Object.keys(noCaptain.body.error.fields)).toEqual(expect.arrayContaining(['captain.name', 'captain.phone']))
    const r = (await A.agent.post(url2).send(team({ captain, members: [{ categoryId: drone.id, name: 'Meena', phone: '98400 66666' }, { categoryId: cap.id, name: 'Ravi', phone: '98400 88888' }] })).expect(201)).body
    expect(members(r.team)).toEqual(['Meena:Drone operator', 'Ravi:Captain'])
  })

  it('same scoping: the customer gets the captain only; the captain gets the customer’s phone and the list; members never the customer’s phone', async () => {
    const b = await booking('Divya Menon', '98400 12345')
    const trad = await cat('Traditional photographer')
    const candid = await cat('Candid photographer')
    const r = (await A.agent
      .post(`/api/v1/bookings/${b.id}/team`)
      .send(team({ captain, members: [{ categoryId: trad.id, name: 'Suresh', phone: '98400 33333' }, { categoryId: candid.id, name: 'Arjun', phone: '98400 44444' }] }))
      .expect(201)).body
    expect(r.newMessages.map((m: Msg) => `${m.kind}:${m.toName}:${m.status}`)).toEqual(['CUSTOMER:Divya Menon:READY', 'CAPTAIN:Karthik:READY', 'MEMBER:Suresh:READY', 'MEMBER:Arjun:READY'])
    const [cust, cap, mem1, mem2] = r.newMessages as Msg[]
    expect(cust.phone).toBe('+919840012345')
    expect(cust.message).toContain('Your captain is Karthik – +91 98400 22222')
    for (const s of ['Suresh', 'Arjun', '98400 33333', '98400 44444']) expect(cust.message).not.toContain(s)
    expect(cap.message).toContain('Customer: +91 98400 12345')
    expect(cap.message).toContain('Team: Traditional photographer: Suresh, +91 98400 33333; Candid photographer: Arjun, +91 98400 44444')
    for (const m of [mem1, mem2]) {
      expect(m.message).toContain('Captain: Karthik – +91 98400 22222')
      expect(m.message).not.toContain('98400 12345')
    }
    expect(mem1.message).toContain('assigned as Traditional photographer')
    expect(await prisma.reminder.count({ where: { OR: [{ bookingId: b.id }, { eventBookingId: b.id }] } })).toBe(0)
  })

  it('repeated categories are numbered in the messages, by row order; the saved names have no number', async () => {
    const b = await booking('Sneha Das', '98400 55555')
    const url2 = `/api/v1/bookings/${b.id}/team`
    const trad = await cat('Traditional photographer')
    const candid = await cat('Candid photographer')
    const suresh = { categoryId: trad.id, name: 'Suresh', phone: '98400 33333' }
    const arjun = { categoryId: candid.id, name: 'Arjun', phone: '98400 44444' }
    const ravi = { categoryId: trad.id, name: 'Ravi', phone: '98400 88888' }
    const first = (await A.agent.post(url2).send(team({ captain, members: [suresh, arjun, ravi] })).expect(201)).body
    const text = (r: { newMessages: Msg[] }, to: string) => r.newMessages.find((m) => m.toName === to)?.message ?? ''
    expect(text(first, 'Karthik')).toContain('Traditional photographer 1: Suresh, +91 98400 33333; Candid photographer: Arjun, +91 98400 44444; Traditional photographer 2: Ravi, +91 98400 88888')
    expect(text(first, 'Suresh')).toContain('assigned as Traditional photographer 1 for')
    expect(text(first, 'Ravi')).toContain('assigned as Traditional photographer 2 for')
    expect(text(first, 'Arjun')).toContain('assigned as Candid photographer for')
    expect(members(first.team)).toEqual(['Suresh:Traditional photographer', 'Arjun:Candid photographer', 'Ravi:Traditional photographer'])
    // One of the pair removed: the other has no number any more.
    const after = (await A.agent.put(url2).send(team({ captain, members: [arjun, ravi] })).expect(200)).body
    expect(text(after, 'Karthik')).toContain('Candid photographer: Arjun, +91 98400 44444; Traditional photographer: Ravi, +91 98400 88888')
  })

  it('renaming or deleting a category never changes a saved team, its messages, or what an unchanged Update does', async () => {
    const b = await booking('Kavya Iyer', '98400 77777')
    const url2 = `/api/v1/bookings/${b.id}/team`
    const trad = await cat('Traditional photographer')
    const drone = await cat('Drone operator')
    const suresh = { categoryId: trad.id, name: 'Suresh', phone: '98400 33333' }
    const arjun = { categoryId: drone.id, name: 'Arjun', phone: '98400 44444' }
    const first = (await A.agent.post(url2).send(team({ captain, members: [suresh, arjun] })).expect(201)).body
    expect(members(first.team)).toEqual(['Suresh:Traditional photographer', 'Arjun:Drone operator'])
    const memberMsg = (first.newMessages as Msg[]).find((m) => m.toName === 'Suresh')!.message

    await A.agent.patch(`${url}/${trad.id}`).send({ name: 'Traditional photography' }).expect(200)
    await A.agent.delete(`${url}/${drone.id}`).expect(200)
    expect(await names()).toContain('Traditional photography')
    expect(await names()).not.toContain('Drone operator')

    // Saved team and messages: the names they were saved with.
    const saved = (await A.agent.get(url2).expect(200)).body
    expect(members(saved)).toEqual(['Suresh:Traditional photographer', 'Arjun:Drone operator'])
    expect((saved.messages as Msg[]).find((m) => m.toName === 'Suresh')!.message).toBe(memberMsg)
    const rows = await prisma.bookingTeamMember.findMany({ where: { team: { bookingId: b.id }, role: 'MEMBER' }, orderBy: { position: 'asc' } })
    expect(rows.map((m) => m.categoryName)).toEqual(['Traditional photographer', 'Drone operator'])

    // Saving the same team again keeps those names and sends nothing.
    const same = (await A.agent.put(url2).send(team({ captain, members: [suresh, arjun] })).expect(200)).body
    expect(same.newMessages).toEqual([])
    expect(members(same.team)).toEqual(['Suresh:Traditional photographer', 'Arjun:Drone operator'])

    // A member who picks another category gets that category's current name (and a message).
    const candid = await cat('Candid photographer')
    const moved = (await A.agent.put(url2).send(team({ captain, members: [{ ...suresh, categoryId: candid.id }, arjun] })).expect(200)).body
    expect(members(moved.team)).toEqual(['Suresh:Candid photographer', 'Arjun:Drone operator'])
    expect(moved.newMessages.map((m: Msg) => `${m.kind}:${m.toName}`)).toEqual(['CAPTAIN:Karthik', 'MEMBER:Suresh'])

    // Only the member who already had the deleted category keeps it; nobody new can pick it.
    await A.agent.put(url2).send(team({ captain, members: [{ ...suresh, categoryId: candid.id }, { ...arjun, phone: '98400 99999' }] })).expect(400)
    await A.agent.put(url2).send(team({ captain, members: [{ ...suresh, categoryId: drone.id }, arjun] })).expect(400)
  })

  it('renaming or deleting a category never changes a saved customer quotation', async () => {
    const trad = (await list()).find((c) => c.serviceName === 'Traditional videography')!
    const candid = (await list()).find((c) => c.serviceName === 'Candid videography')!
    const body = {
      customerName: 'Divya Raman',
      phone: '98402 55555',
      event: 'Wedding',
      eventDate: isoDaysFromToday(60),
      location: 'Chennai',
      title: 'Photography',
      descriptions: [{ label: trad.serviceName, quantity: 1 }, { label: candid.serviceName, quantity: 2 }],
      items: [],
      price: 60000,
    }
    const q = (await A.agent.post('/api/v1/customer-quotations').send(body).expect(201)).body as { id: string; descriptions: { label: string; quantity: number }[] }
    expect(q.descriptions.map((d) => d.label)).toEqual(['Traditional videography', 'Candid videography'])
    await A.agent.patch(`${url}/${trad.id}`).send({ serviceName: 'Classic videography', roleName: 'Classic videographer' }).expect(200)
    await A.agent.delete(`${url}/${candid.id}`).expect(200)
    const after = (await A.agent.get(`/api/v1/customer-quotations/${q.id}`).expect(200)).body as { descriptions: { label: string; quantity: number }[] }
    expect(after.descriptions.map((d) => `${d.label}×${d.quantity}`)).toEqual(['Traditional videography×1', 'Candid videography×2'])
    expect((await prisma.customerQuotationItem.findMany({ where: { quotationId: q.id }, orderBy: { position: 'asc' } })).map((i) => i.label)).toEqual(['Traditional videography', 'Candid videography'])
    // It can still be saved again as it was.
    await A.agent.put(`/api/v1/customer-quotations/${q.id}`).send(body).expect(200)
  })

  it('studio isolation: another studio can’t read or change this list (its own list is separate)', async () => {
    const mine = await list()
    const theirs = await list(B)
    expect(theirs.map((c) => c.id).filter((id) => mine.some((m) => m.id === id))).toEqual([])
    await B.agent.delete(`${url}/${mine[0].id}`).expect(404)
    await B.agent.patch(`${url}/${mine[1].id}`).send({ name: 'x' }).expect(404)
  })

  it('needs a login', async () => {
    await request(app.getHttpServer()).get(url).expect(401)
    await request(app.getHttpServer()).post(url).send({ name: 'x' }).expect(401)
  })
})
