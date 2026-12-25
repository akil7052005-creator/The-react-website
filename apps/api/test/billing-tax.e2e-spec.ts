import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Settings → Billing & tax → "Enable tax on invoices".

describe('Billing & tax settings', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp // no GSTIN saved
  let B: SignedUp // GSTIN already saved
  let C: SignedUp // no GSTIN; used to check other studios are not touched

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    C = await signup(app)
    await prisma.studio.update({ where: { id: B.studioId }, data: { gstin: '33AAACP0165G1ZT' } })
  })
  afterAll(() => app.close())

  const tax = async (who: SignedUp) => (await who.agent.get('/api/v1/settings/tax').expect(200)).body

  it('step 1: a studio with no GSTIN starts OFF; one with a GSTIN on file starts ON', async () => {
    expect(await tax(A)).toEqual({ enabled: false, gstin: null })
    expect(await tax(B)).toEqual({ enabled: true, gstin: '33AAACP0165G1ZT' })
  })

  it('step 1: a studio with a GSTIN can switch it off and on again, freely', async () => {
    expect((await B.agent.put('/api/v1/settings/tax').send({ enabled: false }).expect(200)).body).toEqual({ enabled: false, gstin: '33AAACP0165G1ZT' })
    expect(await tax(B)).toEqual({ enabled: false, gstin: '33AAACP0165G1ZT' })
    expect((await B.agent.put('/api/v1/settings/tax').send({ enabled: true }).expect(200)).body.enabled).toBe(true)
    expect(await tax(B)).toMatchObject({ enabled: true })
  })

  it('step 1: it cannot be turned on without a GSTIN, and nothing changes', async () => {
    const res = await A.agent.put('/api/v1/settings/tax').send({ enabled: true }).expect(400)
    expect(res.body.error.fields.gstin).toMatch(/GSTIN/)
    expect(await tax(A)).toEqual({ enabled: false, gstin: null })
    expect((await prisma.studio.findUniqueOrThrow({ where: { id: A.studioId } })).taxEnabled).toBeNull()
  })

  it('step 1: turning it off is allowed without a GSTIN, and a bad body is refused', async () => {
    await A.agent.put('/api/v1/settings/tax').send({ enabled: false }).expect(200)
    await A.agent.put('/api/v1/settings/tax').send({ enabled: 'yes' }).expect(400)
    await A.agent.put('/api/v1/settings/tax').send({}).expect(400)
  })

  it("step 1: one studio's choice never reaches another, and the page needs a login", async () => {
    expect(await tax(C)).toEqual({ enabled: false, gstin: null })
    expect(await tax(B)).toMatchObject({ enabled: true })
    await (await import('supertest')).default(app.getHttpServer()).get('/api/v1/settings/tax').expect(401)
  })
})
