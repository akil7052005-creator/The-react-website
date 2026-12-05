import './shared-categories-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { backfillRoleNames } from '../src/shared-categories/backfill-role-names'
import { restoreSharedCategoriesFlag } from './shared-categories-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// The one-time fix: a "Drone" sold in quotations gets the role "Drone operator"; other rows are not touched.

describe('Role-name backfill', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let C: SignedUp
  const list = async (who: SignedUp) => (await who.agent.get('/api/v1/categories').expect(200)).body as { roleName: string; serviceName: string | null }[]
  const quote = (studioId: string, seq: number, labels: string[]) =>
    prisma.customerQuotation.create({
      data: { studioId, seq, number: `Q-${seq}`, customerName: 'X', phone: '+919840012345', event: 'Wedding', eventDate: new Date(isoDaysFromToday(30)), location: 'Madurai', title: 'Wedding', pricePaise: 100, items: { create: labels.map((label, position) => ({ kind: 'description', label, quantity: 1, position })) } },
    })

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    await prisma.platformSetting.deleteMany({ where: { key: 'backfill_role_names_v1' } })
    A = await signup(app)
    B = await signup(app)
    C = await signup(app)
    // A: no Drone category at all. B: "Drone" added in Assign team as a role. C: never quoted a Drone.
    await list(A)
    await list(B)
    await list(C)
    await B.agent.post('/api/v1/categories').send({ roleName: 'Drone' }).expect(201)
    await B.agent.post('/api/v1/categories').send({ roleName: 'Helper' }).expect(201)
    await quote(A.studioId, 1, ['Traditional photography', 'Drone'])
    await quote(B.studioId, 1, ['drone'])
    await quote(C.studioId, 1, ['Traditional photography'])
  })
  afterAll(async () => {
    await app?.close()
    restoreSharedCategoriesFlag()
  })

  it('gives Drone its role, changes nothing else, and runs only once', async () => {
    const before = await list(C)
    const changes = (await backfillRoleNames(prisma))!
    expect(changes.map((c) => `${c.action}:${c.from ?? '-'}>${c.to}`).sort()).toEqual(['created:->Drone operator', 'updated:Drone>Drone operator'])
    for (const who of [A, B]) expect((await list(who)).filter((c) => c.serviceName === 'Drone').map((c) => c.roleName)).toEqual(['Drone operator'])
    expect((await list(B)).find((c) => c.roleName === 'Helper')).toMatchObject({ serviceName: null })
    expect(await list(C)).toEqual(before)
    expect(await backfillRoleNames(prisma)).toBeNull()
  })
})
