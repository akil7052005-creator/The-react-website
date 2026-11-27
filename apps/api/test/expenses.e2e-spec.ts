import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { DEFAULT_EXPENSE_CATEGORIES } from '@weddyzone/shared'
import { createTestApp, isoDaysFromToday, pngBuffer, resetDb, signup, type SignedUp } from './helpers'

describe('Expenses', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let priya: { id: string }
  let reception: { id: string }
  let cats: { id: string; name: string; isDefault: boolean }[]
  const cat = (name: string) => cats.find((c) => c.name === name)!.id

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    B = await signup(app)
    priya = (await A.agent.post('/api/v1/clients').send({ name: 'Priya Raman', phone: '98400 11111', city: 'Chennai' }).expect(201)).body
    const event = (title: string, date: string) =>
      A.agent.post('/api/v1/events').send({ clientId: priya.id, title, type: 'WEDDING', date, venue: 'Hall', city: 'Chennai' }).expect(201)
    await event('Engagement', isoDaysFromToday(2))
    reception = (await event('Reception', isoDaysFromToday(5))).body
    cats = (await A.agent.get('/api/v1/expenses/categories').expect(200)).body
  })
  afterAll(() => app.close())

  const entry = (extra: Record<string, unknown> = {}) => ({
    customerId: priya.id,
    eventId: reception.id,
    date: isoDaysFromToday(-1),
    paymentMode: 'UPI',
    status: 'PAID',
    items: [
      { categoryId: cat('Photographer salary'), amount: 5000 },
      { categoryId: cat('Travel'), amount: 3200, note: 'Cab to venue' },
      { categoryId: cat('Food'), amount: 3000 },
    ],
    ...extra,
  })

  it('every studio starts with the seven default categories', () => {
    expect(cats.map((c) => c.name)).toEqual([...DEFAULT_EXPENSE_CATEGORIES])
    expect(cats.every((c) => c.isDefault)).toBe(true)
  })

  it('saving 3 rows creates one entry with 3 items, in order, total worked out by the server (₹11,200)', async () => {
    const res = await A.agent.post('/api/v1/expenses/entries').send(entry()).expect(201)
    expect(res.body).toMatchObject({ totalPaise: 1120000, itemCount: 3, status: 'PAID', paymentMode: 'UPI', event: { title: 'Reception' } })
    expect(res.body.items.map((i: { category: { name: string }; amountPaise: number; position: number }) => [i.position, i.category.name, i.amountPaise])).toEqual([
      [0, 'Photographer salary', 500000],
      [1, 'Travel', 320000],
      [2, 'Food', 300000],
    ])
    expect(res.body.items[1].note).toBe('Cab to venue')
    expect(await prisma.expenseEntry.count()).toBe(1)
    expect(await prisma.expenseItem.count()).toBe(3)
  })

  it('a total the browser sends is ignored: the server adds the items', async () => {
    const res = await A.agent.post('/api/v1/expenses/entries').send({ ...entry({ items: [{ categoryId: cat('Stay'), amount: 100 }] }), totalPaise: 999 }).expect(201)
    expect(res.body.totalPaise).toBe(10000)
    await A.agent.delete(`/api/v1/expenses/entries/${res.body.id}`).expect(204)
  })

  let todayId = ''
  it('yesterday ₹11,200 + today ₹24,800 → grand total ₹36,000; Page 2 lists oldest first', async () => {
    const today = await A.agent
      .post('/api/v1/expenses/entries')
      .send(entry({ date: isoDaysFromToday(0), eventId: '', status: 'PENDING', paymentMode: 'CASH', items: [{ categoryId: cat('Equipment rental'), amount: 16000 }, { categoryId: cat('Album printing'), amount: 8800 }] }))
      .expect(201)
    todayId = today.body.id
    expect(today.body).toMatchObject({ totalPaise: 2480000, event: null, status: 'PENDING' })
    const page2 = (await A.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(200)).body
    expect(page2.customer).toMatchObject({ name: 'Priya Raman', eventCount: 2 })
    expect(page2.entries.map((e: { totalPaise: number }) => e.totalPaise)).toEqual([1120000, 2480000])
    expect(page2.totals).toEqual({ totalPaise: 3600000, paidPaise: 1120000, pendingPaise: 2480000, status: 'PENDING' })
  })

  it('Page 1 matches Page 2: latest event, status, pending amount and grand total', async () => {
    const page1 = (await A.agent.get('/api/v1/expenses/customers').expect(200)).body
    expect(page1.meta.total).toBe(1)
    expect(page1.data[0]).toMatchObject({
      customer: { id: priya.id, name: 'Priya Raman' },
      latestEvent: { title: 'Reception' }, // by event date, not by when it was added
      status: 'PENDING',
      totalPaise: 3600000,
      pendingPaise: 2480000,
      entryCount: 2,
    })
    expect((await A.agent.get('/api/v1/expenses/customers?status=PAID').expect(200)).body.meta.total).toBe(0)
    expect((await A.agent.get('/api/v1/expenses/customers?search=11111').expect(200)).body.meta.total).toBe(1)
    expect((await A.agent.get('/api/v1/expenses/customers?search=nobody').expect(200)).body.meta.total).toBe(0)
    expect((await A.agent.get('/api/v1/expenses/summary').expect(200)).body).toEqual({ totalPaise: 3600000, paidPaise: 1120000, pendingPaise: 2480000, entryCount: 2 })
    // A date range counts only the entries in it.
    const t = isoDaysFromToday(0)
    expect((await A.agent.get(`/api/v1/expenses/summary?from=${t}&to=${t}`).expect(200)).body.totalPaise).toBe(2480000)
  })

  it('editing replaces the items and updates the totals; deleting removes the entry from every total', async () => {
    const edited = await A.agent
      .put(`/api/v1/expenses/entries/${todayId}`)
      .send(entry({ date: isoDaysFromToday(0), status: 'PAID', items: [{ categoryId: cat('Other'), amount: 1000 }, { categoryId: cat('Stay'), amount: 4000 }] }))
      .expect(200)
    expect(edited.body).toMatchObject({ totalPaise: 500000, itemCount: 2, status: 'PAID' })
    expect(edited.body.items.map((i: { category: { name: string } }) => i.category.name)).toEqual(['Other', 'Stay'])
    expect((await A.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(200)).body.totals).toMatchObject({ totalPaise: 1620000, status: 'PAID' })

    await A.agent.delete(`/api/v1/expenses/entries/${todayId}`).expect(204)
    expect((await prisma.expenseEntry.findUniqueOrThrow({ where: { id: todayId } })).deletedAt).not.toBeNull() // soft delete
    const page2 = (await A.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(200)).body
    expect(page2.entries).toHaveLength(1)
    expect(page2.totals.totalPaise).toBe(1120000)
    expect((await A.agent.get('/api/v1/expenses/customers').expect(200)).body.data[0].totalPaise).toBe(1120000)
    await A.agent.get(`/api/v1/expenses/entries/${todayId}`).expect(404)
  })

  it('refuses bad input: zero amounts, another customer’s event, a category from another studio', async () => {
    await A.agent.post('/api/v1/expenses/entries').send(entry({ items: [{ categoryId: cat('Food'), amount: 0 }] })).expect(400)
    await A.agent.post('/api/v1/expenses/entries').send(entry({ items: [] })).expect(400)
    const other = (await A.agent.post('/api/v1/clients').send({ name: 'Other Client', phone: '98400 22222' }).expect(201)).body
    const res = await A.agent.post('/api/v1/expenses/entries').send(entry({ customerId: other.id })).expect(400)
    expect(res.body.error.fields.eventId).toBeDefined()
    const bCats = (await B.agent.get('/api/v1/expenses/categories').expect(200)).body
    await A.agent.post('/api/v1/expenses/entries').send(entry({ items: [{ categoryId: bCats[0].id, amount: 10 }] })).expect(400)
  })

  it('one studio can’t see or change another studio’s expenses (404 everywhere)', async () => {
    const entryId = (await A.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(200)).body.entries[0].id
    expect((await B.agent.get('/api/v1/expenses/customers').expect(200)).body.meta.total).toBe(0)
    expect((await B.agent.get('/api/v1/expenses/summary').expect(200)).body.totalPaise).toBe(0)
    await B.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(404)
    await B.agent.get(`/api/v1/expenses/customers/${priya.id}/events`).expect(404)
    await B.agent.get(`/api/v1/expenses/entries/${entryId}`).expect(404)
    await B.agent.put(`/api/v1/expenses/entries/${entryId}`).send(entry({ customerId: priya.id })).expect(404)
    await B.agent.delete(`/api/v1/expenses/entries/${entryId}`).expect(404)
    await B.agent.post(`/api/v1/expenses/entries/${entryId}/attachments`).attach('file', pngBuffer(), 'bill.png').expect(404)
    await B.agent.patch(`/api/v1/expenses/categories/${cat('Food')}`).send({ name: 'Mine' }).expect(404)
    await B.agent.delete(`/api/v1/expenses/categories/${cat('Food')}`).expect(404)
    // B can't file an expense against A's customer either.
    await B.agent.post('/api/v1/expenses/entries').send(entry()).expect(400)
    expect((await prisma.expenseEntry.findUniqueOrThrow({ where: { id: entryId } })).deletedAt).toBeNull()
  })

  it('categories: new ones appear at once; duplicates (any case) refused; defaults and used ones can’t be deleted', async () => {
    const drone = (await A.agent.post('/api/v1/expenses/categories').send({ name: '  Drone  pilot ' }).expect(201)).body
    expect(drone).toMatchObject({ name: 'Drone pilot', isDefault: false })
    expect((await A.agent.get('/api/v1/expenses/categories').expect(200)).body.map((c: { name: string }) => c.name)).toContain('Drone pilot')
    const dup = await A.agent.post('/api/v1/expenses/categories').send({ name: 'DRONE PILOT' }).expect(409)
    expect(dup.body.error.fields.name).toBe('A category with this name already exists')
    await A.agent.post('/api/v1/expenses/categories').send({ name: 'travel' }).expect(409)
    await A.agent.post('/api/v1/expenses/categories').send({ name: '   ' }).expect(400)
    // Another studio may use the same name.
    await B.agent.post('/api/v1/expenses/categories').send({ name: 'Drone pilot' }).expect(201)

    await A.agent.patch(`/api/v1/expenses/categories/${drone.id}`).send({ name: 'Drone operator' }).expect(200)
    await A.agent.patch(`/api/v1/expenses/categories/${cat('Food')}`).send({ name: 'Meals' }).expect(400)
    await A.agent.delete(`/api/v1/expenses/categories/${cat('Food')}`).expect(409)
    // Used by an expense: can't be deleted.
    const used = (await A.agent.post('/api/v1/expenses/entries').send(entry({ items: [{ categoryId: drone.id, amount: 2500 }] })).expect(201)).body
    const refused = await A.agent.delete(`/api/v1/expenses/categories/${drone.id}`).expect(409)
    expect(refused.body.error.message).toMatch(/used by 1 expense/)
    await A.agent.delete(`/api/v1/expenses/entries/${used.id}`).expect(204)
    const spare = (await A.agent.post('/api/v1/expenses/categories').send({ name: 'Spare' }).expect(201)).body
    await A.agent.delete(`/api/v1/expenses/categories/${spare.id}`).expect(204)
  })

  it('bills: images or PDFs up to 5 MB, shown on the entry, removable', async () => {
    const entryId = (await A.agent.get(`/api/v1/expenses/customers/${priya.id}`).expect(200)).body.entries[0].id
    const up = await A.agent.post(`/api/v1/expenses/entries/${entryId}/attachments`).attach('file', pngBuffer(), 'fuel-bill.png').expect(201)
    expect(up.body).toMatchObject({ fileName: 'fuel-bill.png', mimeType: 'image/png' })
    expect(up.body.fileUrl).toMatch(/^\/api\/v1\/files\//)
    await A.agent.get(up.body.fileUrl).expect(200)
    await B.agent.get(up.body.fileUrl).expect(404)
    await A.agent.post(`/api/v1/expenses/entries/${entryId}/attachments`).attach('file', Buffer.from('not a picture'), 'notes.txt').expect(422)
    expect((await A.agent.get(`/api/v1/expenses/entries/${entryId}`).expect(200)).body.attachments).toHaveLength(1)
    await A.agent.delete(`/api/v1/expenses/entries/${entryId}/attachments/${up.body.id}`).expect(204)
    expect((await A.agent.get(`/api/v1/expenses/entries/${entryId}`).expect(200)).body.attachments).toHaveLength(0)
  })
})
