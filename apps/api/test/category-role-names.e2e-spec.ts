import './cq-flag-on'
import './shared-categories-flag-on'
import './team-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { backfillAllRoleNames, CAPTAIN_SERVICE_CLEANUP_KEY, removeCaptainServices, ROLE_BACKFILL_V2_KEY, undoAllRoleNames } from '../src/shared-categories/backfill-role-names'
import { restoreCqFlag } from './cq-flag'
import { restoreSharedCategoriesFlag } from './shared-categories-flag'
import { restoreTeamFlag } from './team-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Every service gets a role, not only Drone: the one-time fix (v2) for what is already there ("TV" typed into a
// quotation → "TV operator"; a blank role name filled), and from now on a typed service gets its category when
// the quotation is saved or when Assign team starts from it.

jest.setTimeout(60_000)

type Cat = { id: string; roleName: string; serviceName: string | null; isRoleOnly: boolean }

describe('Category role names for every service', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let C: SignedUp
  let seq = 0
  const list = async (who: SignedUp) => (await who.agent.get('/api/v1/categories').expect(200)).body as Cat[]
  const pairs = async (who: SignedUp) => (await list(who)).filter((c) => c.serviceName).map((c) => `${c.serviceName} > ${c.roleName}`)
  /** A quotation as it is in the database already (written directly, so nothing runs when it is saved). */
  const oldQuote = (studioId: string, labels: [string, number][], bookingId: string | null = null) =>
    prisma.customerQuotation.create({
      data: {
        studioId,
        seq: ++seq,
        number: `Q-${seq}`,
        customerName: 'Akilesh',
        phone: '+919840012345',
        event: 'Wedding',
        eventDate: new Date(isoDaysFromToday(30)),
        location: 'Madurai',
        title: 'Wedding',
        pricePaise: 100,
        ...(bookingId ? { status: 'ACCEPTED' as const, bookingId } : {}),
        items: { create: labels.map(([label, quantity], position) => ({ kind: 'description', label, quantity, position })) },
      },
    })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    await prisma.platformSetting.deleteMany({ where: { key: ROLE_BACKFILL_V2_KEY } })
    A = await signup(app)
    B = await signup(app)
    C = await signup(app)
    // A: a list with one blank role name; services typed into quotations (TV ×2, Photo booth, Drone photography).
    await list(A)
    await prisma.studioCategory.updateMany({ where: { studioId: A.studioId, nameKey: 'candid videographer' }, data: { roleName: '' } })
    await oldQuote(A.studioId, [
      ['Traditional photography', 2],
      ['TV', 2],
      ['Photo booth', 1],
      ['Drone photography', 1],
      // Not services: the Captain role, and a role name typed instead of its service.
      ['Captain', 1],
      ['Candid photographer', 1],
    ])
    // B: "TV" was added in Assign team (a role only), and quoted as "tv"; "Helper" is a role that sells nothing.
    await list(B)
    await B.agent.post('/api/v1/categories').send({ roleName: 'TV' }).expect(201)
    await B.agent.post('/api/v1/categories').send({ roleName: 'Helper' }).expect(201)
    await oldQuote(B.studioId, [['tv', 2]])
    // C: quotations only, the list never opened.
    await oldQuote(C.studioId, [['LED wall', 1]])
  })
  afterAll(async () => {
    await app?.close()
    restoreCqFlag()
    restoreSharedCategoriesFlag()
    restoreTeamFlag()
  })

  it('the one-time fix: every unmapped service and blank role name gets a role; nothing else changes; runs once; can be undone', async () => {
    const changes = (await backfillAllRoleNames(prisma))!
    const by = (who: SignedUp) =>
      changes
        .filter((c) => c.studioId === who.studioId)
        .map((c) => `${c.action}:${c.from ?? '-'}>${c.to}${c.service ? ` [${c.service}]` : ''}`)
        .sort()
    expect(by(A)).toEqual(['created:->Drone photographer [Drone photography]', 'created:->Photo booth operator [Photo booth]', 'created:->TV operator [TV]', 'filled:>Candid videographer [Candid videography]'])
    expect(by(B)).toEqual(['updated:TV>TV operator [TV]'])
    expect(by(C)).toEqual(['created:->LED wall operator [LED wall]'])

    expect(await pairs(A)).toEqual(
      expect.arrayContaining(['Traditional photography > Traditional photographer', 'Candid videography > Candid videographer', 'TV > TV operator', 'Photo booth > Photo booth operator', 'Drone photography > Drone photographer']),
    )
    expect((await list(A)).every((c) => c.roleName.trim())).toBe(true)
    expect((await list(B)).filter((c) => c.serviceName === 'TV').map((c) => c.roleName)).toEqual(['TV operator'])
    expect((await list(B)).find((c) => c.roleName === 'Helper')).toMatchObject({ serviceName: null, isRoleOnly: true })
    expect(await pairs(C)).toContain('LED wall > LED wall operator')
    expect(await backfillAllRoleNames(prisma)).toBeNull()

    // Undo puts every row back as it was; running it again gives the same result.
    expect(await undoAllRoleNames(prisma)).toBe(changes.length)
    expect((await prisma.studioCategory.findFirst({ where: { studioId: A.studioId, nameKey: 'candid videographer' } }))?.roleName).toBe('')
    expect(await prisma.studioCategory.count({ where: { studioId: A.studioId, serviceKey: 'tv' } })).toBe(0)
    expect(await prisma.studioCategory.findFirst({ where: { studioId: B.studioId, nameKey: 'tv' } })).toMatchObject({ roleName: 'TV', serviceName: null })
    expect((await backfillAllRoleNames(prisma))!.length).toBe(changes.length)
  })

  it('Assign team from a quotation with a typed service (TV ×2): both rows get "TV operator", never a blank', async () => {
    const booking = (await C.agent.post('/api/v1/bookings').send({ customerName: 'Akilesh', phone: '98400 12345', eventName: 'Wedding', eventDate: isoDaysFromToday(30), orderPrice: 200000, advance: 0 }).expect(201)).body as { id: string }
    // Typed into the quotation, with no category: as Akilesh's "TV" was.
    await oldQuote(C.studioId, [['Traditional photography', 1], ['Drone', 1], ['TV', 2]], booking.id)
    expect(await prisma.studioCategory.count({ where: { studioId: C.studioId, serviceKey: 'tv' } })).toBe(0)
    const rows = (await C.agent.get(`/api/v1/bookings/${booking.id}/team/suggestion`).expect(200)).body as { categoryId: string }[]
    const names = new Map((await list(C)).map((c) => [c.id, c.roleName]))
    expect(rows.map((r) => names.get(r.categoryId) ?? '')).toEqual(['Traditional photographer', 'Drone operator', 'TV operator', 'TV operator'])
  })

  it('from now on: a service typed into a quotation becomes a category with its role when the quotation is saved', async () => {
    const body = {
      customerName: 'Divya',
      phone: '98402 55555',
      event: 'Wedding',
      eventDate: isoDaysFromToday(60),
      location: 'Chennai',
      title: 'Wedding photography',
      descriptions: [
        { label: 'Candid photography', quantity: 1 },
        { label: 'Crane', quantity: 1 },
      ],
      price: 50000,
    }
    const q = (await A.agent.post('/api/v1/customer-quotations').send(body).expect(201)).body as { id: string }
    expect(await pairs(A)).toContain('Crane > Crane operator')
    // Editing it to add another typed service does the same.
    await A.agent
      .put(`/api/v1/customer-quotations/${q.id}`)
      .send({ ...body, descriptions: [...body.descriptions, { label: 'Pre-wedding videography', quantity: 1 }] })
      .expect(200)
    expect(await pairs(A)).toContain('Pre-wedding videography > Pre-wedding videographer')
    // A service already in the list is not added twice (any spelling).
    const before = (await list(A)).length
    await A.agent.post('/api/v1/customer-quotations').send({ ...body, descriptions: [{ label: 'crane', quantity: 1 }] }).expect(201)
    expect((await list(A)).length).toBe(before)
  })

  it('Captain (or a role name) typed into a quotation is not a service; a "Captain operator" the fix made is removed once', async () => {
    const before = (await list(A)).length
    await A.agent
      .post('/api/v1/customer-quotations')
      .send({ customerName: 'Divya', phone: '98402 55555', event: 'Wedding', eventDate: isoDaysFromToday(60), location: 'Chennai', title: 'Wedding', price: 50000, descriptions: [{ label: 'Captain', quantity: 1 }, { label: 'Traditional photographer', quantity: 1 }] })
      .expect(201)
    expect((await list(A)).length).toBe(before)

    // As live had it: v2 made "Captain operator" for a typed "Captain". C made a "Captain" service itself: kept.
    const bad = await prisma.studioCategory.create({ data: { studioId: A.studioId, name: 'Captain operator', nameKey: 'captain operator', roleName: 'Captain operator', serviceName: 'Captain', serviceKey: 'captain', isRoleOnly: false } })
    const own = await prisma.studioCategory.create({ data: { studioId: C.studioId, name: 'Captain operator', nameKey: 'captain operator', roleName: 'Captain operator', serviceName: 'Captain', serviceKey: 'captain', isRoleOnly: false } })
    const v2 = await prisma.platformSetting.findUniqueOrThrow({ where: { key: ROLE_BACKFILL_V2_KEY } })
    await prisma.platformSetting.update({ where: { key: ROLE_BACKFILL_V2_KEY }, data: { value: [...(v2.value as object[]), { studioId: A.studioId, categoryId: bad.id, action: 'created', from: null, to: 'Captain operator', service: 'Captain' }] } })
    await prisma.platformSetting.deleteMany({ where: { key: CAPTAIN_SERVICE_CLEANUP_KEY } })

    expect(await removeCaptainServices(prisma)).toEqual([{ studioId: A.studioId, categoryId: bad.id, name: 'Captain operator' }])
    expect(await prisma.studioCategory.findUnique({ where: { id: bad.id } })).toBeNull()
    expect(await prisma.studioCategory.findUnique({ where: { id: own.id } })).not.toBeNull()
    expect((await list(A)).filter((c) => c.roleName === 'Captain')).toHaveLength(1)
    expect(await removeCaptainServices(prisma)).toBeNull()
  })

  it('"+ Add new category" in a quotation still suggests the role; a role added in Assign team stays a role only', async () => {
    const made = (await A.agent.post('/api/v1/categories').send({ serviceName: 'Jimmy jib' }).expect(201)).body as Cat
    expect(made).toMatchObject({ serviceName: 'Jimmy jib', roleName: 'Jimmy jib operator' })
    const role = (await A.agent.post('/api/v1/categories').send({ roleName: 'Assistant' }).expect(201)).body as Cat
    expect(role).toMatchObject({ serviceName: null, isRoleOnly: true, roleName: 'Assistant' })
  })
})
