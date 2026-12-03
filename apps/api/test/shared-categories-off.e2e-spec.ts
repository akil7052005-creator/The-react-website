import './shared-categories-flag-off'
import './team-flag-on'
import './cq-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { restoreCqFlag } from './cq-flag'
import { restoreSharedCategoriesFlag } from './shared-categories-flag'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// SHARED_CATEGORIES_ENABLED off (the default) with Assign team and Customer quotations on: the new address
// doesn't exist, /auth/me is unchanged, and both features work exactly as before.

describe('Shared categories switched off', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 50 } })
  })
  afterAll(async () => {
    restoreSharedCategoriesFlag()
    restoreTeamFlag()
    restoreCqFlag()
    await app?.close()
  })

  it('every new address answers 404 and /auth/me does not mention it', async () => {
    const features = (await A.agent.get('/api/v1/auth/me').expect(200)).body.features
    expect(features).toEqual({ faceRecognition: false, assignTeam: true, customerQuotations: true })
    const id = '11111111-1111-4111-8111-111111111111'
    await A.agent.get('/api/v1/categories').expect(404)
    await A.agent.post('/api/v1/categories').send({ name: 'Drone' }).expect(404)
    await A.agent.patch(`/api/v1/categories/${id}`).send({ name: 'Drone' }).expect(404)
    await A.agent.delete(`/api/v1/categories/${id}`).expect(404)
    expect(await prisma.studioCategory.count()).toBe(0)
  })

  it('Assign team works as before: its own two categories, a member, the same messages', async () => {
    const cats = (await A.agent.get('/api/v1/team-categories').expect(200)).body as { id: string; name: string }[]
    expect(cats.map((c) => c.name)).toEqual(['Traditional photographer', 'Candid photographer'])
    const b = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Priya Raman', phone: '98400 11111', eventName: 'Wedding', eventDate: isoDaysFromToday(20), orderPrice: 120000, advance: 20000 }).expect(201)).body
    const r = (await A.agent
      .post(`/api/v1/bookings/${b.id}/team`)
      .send({ notify: true, captain: { name: 'Karthik', phone: '98400 22222' }, members: [{ categoryId: cats[0].id, name: 'Suresh', phone: '98400 33333' }] })
      .expect(201)).body
    expect(r.newMessages.map((m: { kind: string; toName: string }) => `${m.kind}:${m.toName}`)).toEqual(['CUSTOMER:Priya Raman', 'CAPTAIN:Karthik', 'MEMBER:Suresh'])
    expect(r.newMessages[0].message).toContain('Your captain is Karthik – +91 98400 22222')
    expect(r.newMessages[1].message).toContain('Team: Suresh (Traditional photographer)')
    expect(r.team.members[0]).toMatchObject({ category: 'Traditional photographer', categoryId: cats[0].id })
    expect(await prisma.studioCategory.count()).toBe(0)
  })

  it('Customer quotations work as before', async () => {
    const q = (await A.agent
      .post('/api/v1/customer-quotations')
      .send({ customerName: 'Divya Raman', phone: '98402 55555', event: 'Wedding', eventDate: isoDaysFromToday(60), location: 'Chennai', title: 'Photography', descriptions: [{ label: 'Traditional photography', quantity: 1 }], items: [], price: 60000 })
      .expect(201)).body
    expect(q.descriptions.map((d: { label: string }) => d.label)).toEqual(['Traditional photography'])
    expect(await prisma.studioCategory.count()).toBe(0)
  })
})
