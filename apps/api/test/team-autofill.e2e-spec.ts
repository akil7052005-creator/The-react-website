import './shared-categories-flag-on'
import './team-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { restoreSharedCategoriesFlag } from './shared-categories-flag'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Assign team starts from the linked quotation's quantities, and the Captain may also be a member.

describe('Assign team from a quotation', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let booking: { id: string }
  const url = (path = '') => `/api/v1/bookings/${booking.id}/team${path}`
  const roles = async () => new Map(((await A.agent.get('/api/v1/categories').expect(200)).body as { id: string; roleName: string }[]).map((c) => [c.id, c.roleName]))

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    await prisma.studio.updateMany({ data: { creditBalance: 20 } })
    booking = (await A.agent.post('/api/v1/bookings').send({ customerName: 'Divya', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 100000, advance: 0 }).expect(201)).body
  })
  afterAll(async () => {
    await app?.close()
    restoreSharedCategoriesFlag()
    restoreTeamFlag()
  })

  it('no linked quotation: no rows', async () => {
    expect((await A.agent.get(url('/suggestion')).expect(200)).body).toEqual([])
  })

  it('one row per unit of each service, with its role; a service with no category gets one ("Drone operator")', async () => {
    const items = [
      ['Traditional photography', 2],
      ['Traditional videography', 1],
      ['candid photography', 2],
      ['Drone', 1],
    ] as const
    await prisma.customerQuotation.create({
      data: {
        studioId: A.studioId,
        seq: 1,
        number: 'Q-0001',
        customerName: 'Divya',
        phone: '+919840012345',
        event: 'Wedding',
        eventDate: new Date(isoDaysFromToday(30)),
        location: 'Madurai',
        title: 'Wedding',
        pricePaise: 10_000_000,
        status: 'ACCEPTED',
        bookingId: booking.id,
        items: { create: items.map(([label, quantity], position) => ({ kind: 'description', label, quantity, position })) },
      },
    })
    const rows = (await A.agent.get(url('/suggestion')).expect(200)).body as { categoryId: string }[]
    const names = await roles()
    expect(rows.map((r) => names.get(r.categoryId) ?? '')).toEqual(['Traditional photographer', 'Traditional photographer', 'Traditional videographer', 'Candid photographer', 'Candid photographer', 'Drone operator'])
    await B.agent.get(url('/suggestion')).expect(404)
  })

  it('the Captain can also be a member and gets only the Captain message', async () => {
    const [categoryId] = [...(await roles()).entries()].find(([, name]) => name === 'Candid photographer')!
    const captain = { name: 'Karthik', phone: '98400 22222' }
    const res = (
      await A.agent
        .post(url())
        .send({ captain, members: [{ ...captain, categoryId }, { name: 'Suresh', phone: '98400 33333', categoryId }] })
        .expect(201)
    ).body
    const sent = (res.newMessages as { kind: string; phone: string; message: string }[]).map((m) => `${m.kind}:${m.phone}`).sort()
    expect(sent).toEqual(['CAPTAIN:+919840022222', 'CUSTOMER:+919840012345', 'MEMBER:+919840033333'])
    const toCaptain = res.newMessages.find((m: { kind: string }) => m.kind === 'CAPTAIN').message
    expect(toCaptain).toContain('Candid photographer 1: Karthik')
    expect(toCaptain).toContain('Candid photographer 2: Suresh')
    expect(res.newMessages.find((m: { kind: string }) => m.kind === 'CUSTOMER').message).not.toContain('Suresh')
  })
})
