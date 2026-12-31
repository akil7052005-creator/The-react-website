import './cq-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { cqDateRange } from '@weddyzone/shared'
import sharp from 'sharp'
import { restoreCqFlag } from './cq-flag'
import { createTestApp, isoDaysFromToday, resetDb, signup, type SignedUp } from './helpers'

// Customer quotation templates ("Customize format") and quotations with more than one event. Quotations made without either
// must be exactly as before (customer-quotations.e2e-spec.ts covers those).

jest.setTimeout(120_000)

interface Format {
  id: string
  name: string
  isDefault: boolean
  config: { colours: Record<string, string>; order: string[]; hidden: string[]; labels: Record<string, string>; showThanks: boolean }
}
interface Cq {
  id: string
  currentVersion: number
  changedSinceVersion: boolean
  formatId: string | null
  descriptions: { id: string; label: string; quantity: number }[]
  extraEvents: { id: string; event: string; eventDate: string; endDate: string | null; location: string; descriptions: { id: string; label: string; quantity: number; icon: string }[] }[]
}

describe('Quotation templates and more than one event', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  const api = '/api/v1/customer-quotations'
  const gold = { name: 'Gold and black', config: { colours: { brand: '#1f1b16', accent: '#b8892b', background: '#fbf6ea' }, order: ['details', 'title', 'table', 'bottom'], hidden: ['footer'], labels: { items: 'What you get', total: 'Package price' }, showThanks: false } }
  const body = (over: Record<string, unknown> = {}) => ({
    customerName: 'Divya Raman',
    phone: '98402 55555',
    event: 'Engagement',
    eventDate: isoDaysFromToday(60),
    location: 'Madurai',
    title: 'Photography and videography',
    descriptions: [{ label: 'Candid photography', quantity: 1 }],
    items: [{ label: '1 album (40 sheets)' }],
    price: 60000,
    ...over,
  })
  const extra = (over: Record<string, unknown> = {}) => ({ event: 'Wedding', eventDate: isoDaysFromToday(62), endDate: isoDaysFromToday(63), location: 'Chennai', descriptions: [{ label: 'Traditional photography', quantity: 2 }, { label: 'Drone', quantity: 1 }], ...over })
  const jpeg = () => sharp({ create: { width: 2160, height: 3000, channels: 3, background: { r: 240, g: 244, b: 248 } } }).jpeg({ quality: 90 }).toBuffer()
  const render = async (id: string) => (await A.agent.get(`${api}/${id}/render`).expect(200)).body
  const generate = async (id: string) => {
    const info = await render(id)
    return (await A.agent.post(`${api}/${id}/generate`).field('hash', info.hash).attach('image', await jpeg(), { filename: 'q.jpg', contentType: 'image/jpeg' }).expect(200)).body as Cq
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

  // ---------------------------------------------------------------- templates

  describe('templates', () => {
    let gold1: Format

    it('start empty; the form’s list (defaults) has none; the built-in design is not a template', async () => {
      expect((await A.agent.get(`${api}/formats`).expect(200)).body).toEqual([])
      expect((await A.agent.get(`${api}/defaults`).expect(200)).body.formats).toEqual([])
    })

    it('create: the settings are checked and tidied (colours in capitals, headings trimmed)', async () => {
      gold1 = (await A.agent.post(`${api}/formats`).send({ ...gold, name: '  Gold   and black ', config: { ...gold.config, labels: { items: '  What you get ', total: 'Package price' } } }).expect(201)).body
      expect(gold1).toMatchObject({ name: 'Gold and black', isDefault: false })
      expect(gold1.config.colours).toEqual({ brand: '#1F1B16', accent: '#B8892B', background: '#FBF6EA' })
      expect(gold1.config.labels).toEqual({ items: 'What you get', total: 'Package price' })
      expect(gold1.config.order).toEqual(['details', 'title', 'table', 'bottom'])
      expect(gold1.config.hidden).toEqual(['footer'])
      expect((await A.agent.get(`${api}/defaults`).expect(200)).body.formats).toEqual([{ id: gold1.id, name: 'Gold and black', isDefault: false }])
    })

    it('refuses anything that is not a fixed choice', async () => {
      const bad = async (config: object, field: string) => {
        const r = await A.agent.post(`${api}/formats`).send({ name: 'X', config }).expect(400)
        expect(Object.keys(r.body.error.fields).join(' ')).toContain(field)
      }
      await bad({ colours: { brand: 'red' } }, 'colours.brand')
      await bad({ colours: { brand: '#12345678' } }, 'colours.brand')
      await bad({ colours: { accent: '#fff;background:url(x)' } }, 'colours.accent')
      await bad({ order: ['title', 'details', 'table'] }, 'order')
      await bad({ order: ['title', 'details', 'table', 'footer'] }, 'order')
      await bad({ hidden: ['table'] }, 'hidden')
      await bad({ headerAlign: 'right' }, 'headerAlign')
      await bad({ labels: { total: 'x'.repeat(41) } }, 'labels.total')
      await A.agent.post(`${api}/formats`).send({ name: '', config: {} }).expect(400)
      await A.agent.post(`${api}/formats`).send({ name: 'x'.repeat(41), config: {} }).expect(400)
      await A.agent.post(`${api}/formats`).send({ config: {} }).expect(400)
    })

    it('names are unique per studio, ignoring capitals; another studio can use the same name', async () => {
      const dup = await A.agent.post(`${api}/formats`).send({ name: 'GOLD AND BLACK', config: {} }).expect(409)
      expect(dup.body.error.fields.name).toMatch(/already have a template/i)
      await B.agent.post(`${api}/formats`).send({ name: 'Gold and black', config: {} }).expect(201)
    })

    it('edit and rename; its own name is not a clash', async () => {
      const r = (await A.agent.put(`${api}/formats/${gold1.id}`).send({ name: 'Gold and black', config: { ...gold.config, showThanks: true } }).expect(200)).body
      expect(r.config.showThanks).toBe(true)
      gold1 = r
      const second = (await A.agent.post(`${api}/formats`).send({ name: 'Plain wine', config: { colours: { brand: '#7B1E3A' } } }).expect(201)).body as Format
      await A.agent.put(`${api}/formats/${second.id}`).send({ name: 'gold and BLACK', config: {} }).expect(409)
    })

    it('another studio cannot read, change, delete, default or use my template', async () => {
      const bList = (await B.agent.get(`${api}/formats`).expect(200)).body as Format[]
      expect(bList.map((f) => f.name)).toEqual(['Gold and black'])
      expect(bList[0].id).not.toBe(gold1.id)
      await B.agent.put(`${api}/formats/${gold1.id}`).send({ name: 'Hijack', config: {} }).expect(404)
      await B.agent.delete(`${api}/formats/${gold1.id}`).expect(404)
      await B.agent.put(`${api}/formats/default`).send({ formatId: gold1.id }).expect(404)
      const r = await B.agent.post(api).send(body({ formatId: gold1.id })).expect(400)
      expect(r.body.error.fields.formatId).toMatch(/no longer exists/i)
    })

    it('the default: one at a time, shown in the list and the form’s options, and can be cleared', async () => {
      const list = (await A.agent.get(`${api}/formats`).expect(200)).body as Format[]
      const wine = list.find((f) => f.name === 'Plain wine')!
      let after = (await A.agent.put(`${api}/formats/default`).send({ formatId: gold1.id }).expect(200)).body as Format[]
      expect(after.filter((f) => f.isDefault).map((f) => f.name)).toEqual(['Gold and black'])
      after = (await A.agent.put(`${api}/formats/default`).send({ formatId: wine.id }).expect(200)).body as Format[]
      expect(after.filter((f) => f.isDefault).map((f) => f.name)).toEqual(['Plain wine'])
      expect((await A.agent.get(`${api}/defaults`).expect(200)).body.formats.filter((f: { isDefault: boolean }) => f.isDefault)).toHaveLength(1)
      after = (await A.agent.put(`${api}/formats/default`).send({ formatId: null }).expect(200)).body as Format[]
      expect(after.some((f) => f.isDefault)).toBe(false)
      await A.agent.put(`${api}/formats/default`).send({ formatId: '8c1e0c2e-5a53-4a52-9a0e-3a3a3a3a3a3a' }).expect(404)
    })

    it('a studio can keep at most 3 templates besides Classic; deleting one makes room, the others stay', async () => {
      const have = ((await A.agent.get(`${api}/formats`).expect(200)).body as Format[]).length
      expect(have).toBeLessThanOrEqual(3)
      for (let i = have; i < 3; i++) await A.agent.post(`${api}/formats`).send({ name: `Template ${i}`, config: {} }).expect(201)
      const over = await A.agent.post(`${api}/formats`).send({ name: 'One too many', config: {} }).expect(400)
      expect(over.body.error.message).toMatch(/at most 3 templates besides Classic/i)
      // The count is per studio: the other studio can still add its own.
      const bExtra = (await B.agent.post(`${api}/formats`).send({ name: 'B second', config: {} }).expect(201)).body as Format
      await B.agent.delete(`${api}/formats/${bExtra.id}`).expect(204)
      // Editing a full set is still fine (it is not a new one).
      const full = (await A.agent.get(`${api}/formats`).expect(200)).body as Format[]
      expect(full).toHaveLength(3)
      await A.agent.put(`${api}/formats/${full[0].id}`).send({ name: full[0].name, config: full[0].config }).expect(200)
      // Deleting one makes room for exactly one more.
      const spare = full.find((x) => /^Template \d+$/.test(x.name)) ?? full[2]
      await A.agent.delete(`${api}/formats/${spare.id}`).expect(204)
      const again = (await A.agent.post(`${api}/formats`).send({ name: 'Fits now', config: {} }).expect(201)).body as Format
      await A.agent.post(`${api}/formats`).send({ name: 'Over again', config: {} }).expect(400)
      await A.agent.delete(`${api}/formats/${again.id}`).expect(204)
      // Tidy: leave the two real ones.
      const all = (await A.agent.get(`${api}/formats`).expect(200)).body as Format[]
      for (const f of all.filter((x) => /^Template \d+$/.test(x.name))) await A.agent.delete(`${api}/formats/${f.id}`).expect(204)
    })

    it('a quotation with no template (or a template that changes nothing) is drawn as the built-in design: no `format` in what the image shows', async () => {
      const plain = (await A.agent.post(api).send(body()).expect(201)).body as Cq
      expect(plain.formatId).toBeNull()
      const d = (await render(plain.id)).data
      expect(d).not.toHaveProperty('format')
      expect(d).not.toHaveProperty('events')
      const same = (await A.agent.post(`${api}/formats`).send({ name: 'Same as Classic', config: {} }).expect(201)).body as Format
      const withSame = (await A.agent.post(api).send(body({ formatId: same.id })).expect(201)).body as Cq
      expect(withSame.formatId).toBe(same.id)
      const dSame = (await render(withSame.id)).data
      expect(dSame).not.toHaveProperty('format')
      // And it hashes like the plain one made from the same words, so a template that changes nothing regenerates nothing.
      expect((await render(withSame.id)).hash).toBe((await render(plain.id)).hash)
      // Tidy (a studio keeps at most 3 templates, and later tests make their own).
      await A.agent.delete(`${api}/formats/${same.id}`).expect(204)
    })

    it('a quotation with a template: the image gets its settings; preview shows them too', async () => {
      const q = (await A.agent.post(api).send(body({ formatId: gold1.id })).expect(201)).body as Cq
      expect(q.formatId).toBe(gold1.id)
      const d = (await render(q.id)).data
      expect(d.format).toMatchObject({ colours: { brand: '#1F1B16', accent: '#B8892B', background: '#FBF6EA' }, order: ['details', 'title', 'table', 'bottom'], hidden: ['footer'], labels: { items: 'What you get', total: 'Package price' } })
      const p = (await A.agent.post(`${api}/preview`).send(body({ formatId: gold1.id })).expect(200)).body
      expect(p.format.colours.brand).toBe('#1F1B16')
      expect((await A.agent.post(`${api}/preview`).send(body()).expect(200)).body).not.toHaveProperty('format')
    })

    it('changing a quotation’s template makes the saved image out of date; editing the template itself changes how it is drawn next time but flags nothing', async () => {
      const q0 = (await A.agent.post(api).send(body({ formatId: gold1.id })).expect(201)).body as Cq
      const q1 = await generate(q0.id)
      expect(q1.currentVersion).toBe(1)
      expect(q1.changedSinceVersion).toBe(false)
      // The same quotation drawn again: nothing new.
      expect((await render(q0.id)).version).toBe(1)
      // The studio edits the template: the next image looks different (version null → a new version is made), but the quotation is not "changed".
      await A.agent.put(`${api}/formats/${gold1.id}`).send({ name: 'Gold and black', config: { ...gold.config, colours: { brand: '#222222' } } }).expect(200)
      expect((await A.agent.get(`${api}/${q0.id}`).expect(200)).body.changedSinceVersion).toBe(false)
      expect((await render(q0.id)).version).toBeNull()
      // Picking another template for this quotation does mark it changed.
      const wine = ((await A.agent.get(`${api}/formats`).expect(200)).body as Format[]).find((f) => f.name === 'Plain wine')!
      const saved = (await A.agent.put(`${api}/${q0.id}`).send(body({ formatId: wine.id })).expect(200)).body as Cq
      expect(saved.formatId).toBe(wine.id)
      expect(saved.changedSinceVersion).toBe(true)
      // Back to Classic.
      const classic = (await A.agent.put(`${api}/${q0.id}`).send(body({ formatId: '' })).expect(200)).body as Cq
      expect(classic.formatId).toBeNull()
    })

    it('deleting a template: quotations that used it go back to the built-in design (nothing else about them changes)', async () => {
      const t = (await A.agent.post(`${api}/formats`).send({ name: 'Short lived', config: { colours: { brand: '#0B6B4F' } } }).expect(201)).body as Format
      const q = (await A.agent.post(api).send(body({ formatId: t.id })).expect(201)).body as Cq
      expect((await render(q.id)).data.format.colours.brand).toBe('#0B6B4F')
      await A.agent.delete(`${api}/formats/${t.id}`).expect(204)
      const after = (await A.agent.get(`${api}/${q.id}`).expect(200)).body as Cq
      expect(after.formatId).toBeNull()
      expect(after.descriptions).toHaveLength(1)
      expect((await render(q.id)).data).not.toHaveProperty('format')
    })

    it('a duplicate keeps the template', async () => {
      const q = (await A.agent.post(api).send(body({ formatId: gold1.id })).expect(201)).body as Cq
      expect(((await A.agent.post(`${api}/${q.id}/duplicate`).expect(201)).body as Cq).formatId).toBe(gold1.id)
    })
  })

  // ---------------------------------------------------------------- more than one event

  describe('more than one event', () => {
    let q: Cq

    it('a one-event quotation has no extra events and is drawn as before', async () => {
      const one = (await A.agent.post(api).send(body()).expect(201)).body as Cq
      expect(one.extraEvents).toEqual([])
      expect(await prisma.customerQuotationEvent.count({ where: { quotationId: one.id } })).toBe(0)
    })

    it('rejects an incomplete or impossible extra event', async () => {
      const r = await A.agent.post(api).send(body({ extraEvents: [{ event: '', eventDate: '', location: '', descriptions: [] }] })).expect(400)
      expect(Object.keys(r.body.error.fields).join(' ')).toMatch(/extraEvents\.0\.event/)
      expect(Object.keys(r.body.error.fields).join(' ')).toMatch(/extraEvents\.0\.descriptions/)
      await A.agent.post(api).send(body({ extraEvents: [extra({ endDate: isoDaysFromToday(61) })] })).expect(400)
      await A.agent.post(api).send(body({ extraEvents: Array.from({ length: 6 }, () => extra()) })).expect(400)
    })

    it('create: the first event is the quotation’s own, the others come with their own descriptions in order', async () => {
      q = (await A.agent.post(api).send(body({ extraEvents: [extra(), extra({ event: 'Reception', location: 'Coimbatore', endDate: '', descriptions: [{ label: 'Candid photography', quantity: 1 }] })] })).expect(201)).body
      expect(q.descriptions.map((d) => d.label)).toEqual(['Candid photography'])
      expect(q.extraEvents.map((e) => [e.event, e.location, e.endDate])).toEqual([['Wedding', 'Chennai', isoDaysFromToday(63)], ['Reception', 'Coimbatore', null]])
      expect(q.extraEvents[0].descriptions.map((d) => [d.label, d.quantity, d.icon])).toEqual([['Traditional photography', 2, 'camera'], ['Drone', 1, 'drone']])
      expect(await prisma.customerQuotationItem.count({ where: { quotationId: q.id, kind: 'description' } })).toBe(4)
    })

    it('the image: every event with its own descriptions, and one span of dates', async () => {
      const d = (await render(q.id)).data
      expect(d.events.map((e: { event: string }) => e.event)).toEqual(['Engagement', 'Wedding', 'Reception'])
      expect(d.events[0]).toMatchObject({ location: 'Madurai', descriptions: [{ label: 'Candid photography', quantity: 1 }] })
      expect(d.events[1].descriptions.map((x: { label: string }) => x.label)).toEqual(['Traditional photography', 'Drone'])
      expect(d.events[2]).toMatchObject({ event: 'Reception', location: 'Coimbatore' })
      // The details card shows one span: from the first event's date to the last event's end date.
      expect(d.dateLabel).toBe(cqDateRange(isoDaysFromToday(60), isoDaysFromToday(63)))
      // The first event's own fields are still the top-level ones (what bookings and lists use).
      expect(d).toMatchObject({ event: 'Engagement', location: 'Madurai' })
    })

    it('Preview shows the same events from the unsaved form', async () => {
      const p = (await A.agent.post(`${api}/preview`).send(body({ extraEvents: [extra()] })).expect(200)).body
      expect(p.events.map((e: { event: string }) => e.event)).toEqual(['Engagement', 'Wedding'])
    })

    it('edit: ids are kept, rows change in place, a removed event and its descriptions go, a new one is added', async () => {
      const [e1, e2] = q.extraEvents
      const saved = (
        await A.agent
          .put(`${api}/${q.id}`)
          .send(
            body({
              descriptions: q.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity })),
              extraEvents: [
                { id: e1.id, event: 'Wedding day', eventDate: e1.eventDate, endDate: e1.endDate ?? '', location: e1.location, descriptions: [{ id: e1.descriptions[0].id, label: 'Traditional photography', quantity: 3 }, { label: 'Traditional videography', quantity: 1 }] },
                { event: 'Honeymoon', eventDate: isoDaysFromToday(70), location: 'Goa', descriptions: [{ label: 'Drone', quantity: 1 }] },
              ],
            }),
          )
          .expect(200)
      ).body as Cq
      expect(saved.extraEvents.map((e) => e.event)).toEqual(['Wedding day', 'Honeymoon'])
      expect(saved.extraEvents[0].id).toBe(e1.id)
      expect(saved.extraEvents[0].descriptions[0]).toMatchObject({ id: e1.descriptions[0].id, quantity: 3 })
      expect(saved.extraEvents[0].descriptions.map((d) => d.label)).toEqual(['Traditional photography', 'Traditional videography'])
      // The old second event and its description are gone from the database, not just hidden.
      expect(await prisma.customerQuotationEvent.count({ where: { id: e2.id } })).toBe(0)
      expect(await prisma.customerQuotationItem.count({ where: { quotationId: q.id, eventId: e2.id } })).toBe(0)
      // The dropped description of the first extra event (Drone) is gone too; nothing is left without an event it belongs to.
      expect(await prisma.customerQuotationItem.count({ where: { quotationId: q.id, kind: 'description' } })).toBe(4)
      q = saved
    })

    it('turning every extra event off gives an ordinary one-event quotation again', async () => {
      const plain = (await A.agent.post(api).send(body({ extraEvents: [extra()] })).expect(201)).body as Cq
      const back = (await A.agent.put(`${api}/${plain.id}`).send(body({ descriptions: plain.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity })), extraEvents: [] })).expect(200)).body as Cq
      expect(back.extraEvents).toEqual([])
      expect(await prisma.customerQuotationItem.count({ where: { quotationId: plain.id } })).toBe(2)
      expect((await render(plain.id)).data).not.toHaveProperty('events')
    })

    it('a description of an extra event can’t be claimed from another quotation by id', async () => {
      const other = (await A.agent.post(api).send(body({ extraEvents: [extra()] })).expect(201)).body as Cq
      const stolen = other.extraEvents[0].descriptions[0].id
      const mine = (await A.agent.post(api).send(body()).expect(201)).body as Cq
      const r = (await A.agent.put(`${api}/${mine.id}`).send(body({ descriptions: mine.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity })), extraEvents: [extra({ descriptions: [{ id: stolen, label: 'Mine now', quantity: 1 }] })] })).expect(200)).body as Cq
      expect(r.extraEvents[0].descriptions[0].id).not.toBe(stolen)
      expect(((await A.agent.get(`${api}/${other.id}`).expect(200)).body as Cq).extraEvents[0].descriptions[0].label).toBe('Traditional photography')
    })

    it('a saved image goes out of date when an extra event changes', async () => {
      const m = (await A.agent.post(api).send(body({ extraEvents: [extra()] })).expect(201)).body as Cq
      const g = await generate(m.id)
      expect(g.changedSinceVersion).toBe(false)
      const e = g.extraEvents[0]
      const edited = (await A.agent.put(`${api}/${m.id}`).send(body({ descriptions: g.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity })), extraEvents: [{ id: e.id, event: e.event, eventDate: e.eventDate, endDate: e.endDate ?? '', location: 'Salem', descriptions: e.descriptions.map((d) => ({ id: d.id, label: d.label, quantity: d.quantity })) }] })).expect(200)).body as Cq
      expect(edited.changedSinceVersion).toBe(true)
    })

    it('duplicate copies the events and their descriptions as new rows', async () => {
      const copy = (await A.agent.post(`${api}/${q.id}/duplicate`).expect(201)).body as Cq
      expect(copy.extraEvents.map((e) => e.event)).toEqual(q.extraEvents.map((e) => e.event))
      expect(copy.extraEvents.map((e) => e.descriptions.map((d) => d.label))).toEqual(q.extraEvents.map((e) => e.descriptions.map((d) => d.label)))
      expect(copy.extraEvents[0].id).not.toBe(q.extraEvents[0].id)
      expect(copy.extraEvents[0].descriptions[0].id).not.toBe(q.extraEvents[0].descriptions[0].id)
      // The original is untouched.
      expect(((await A.agent.get(`${api}/${q.id}`).expect(200)).body as Cq).extraEvents).toHaveLength(2)
    })

    it('the list shows the extra events; Add booking’s suggestion still uses the first event', async () => {
      const list = (await A.agent.get(`${api}?limit=100`).expect(200)).body.data as Cq[]
      expect(list.find((x) => x.id === q.id)?.extraEvents).toHaveLength(2)
      const s = (await A.agent.get(`${api}/suggest`).query({ q: 'Divya' }).expect(200)).body as { event: string; location: string }[]
      expect(s.length).toBeGreaterThan(0)
      expect(s.every((x) => x.event === 'Engagement' && x.location === 'Madurai')).toBe(true)
    })

    it('another studio can’t see or change them; deleting the quotation removes them', async () => {
      await B.agent.get(`${api}/${q.id}`).expect(404)
      await B.agent.put(`${api}/${q.id}`).send(body({ extraEvents: [] })).expect(404)
      await A.agent.delete(`${api}/${q.id}`).expect(204)
      // A quotation is only hidden (kept), as before: its events stay with it.
      expect(await prisma.customerQuotationEvent.count({ where: { quotationId: q.id } })).toBe(2)
    })
  })

  // ---------------------------------------------------------------- notes under a description

  describe('notes under a description', () => {
    let q: Cq & { descriptions: { id: string; label: string; notes: string[] }[]; extraEvents: { descriptions: { notes: string[] }[] }[] }
    const withNotes = (notes: unknown, over: Record<string, unknown> = {}) => body({ descriptions: [{ label: 'Candid photography', quantity: 1, notes }], ...over })

    it('a description without notes: no notes in the image data, so its hash is the one it always had', async () => {
      const plain = (await A.agent.post(api).send(body()).expect(201)).body as Cq & { descriptions: { notes: string[] }[] }
      expect(plain.descriptions[0].notes).toEqual([])
      const info = await render(plain.id)
      expect(info.data.descriptions[0]).toEqual({ label: 'Candid photography', quantity: 1, icon: 'aperture' })
      // Saving the same text again with notes left empty changes nothing.
      await A.agent.put(`${api}/${plain.id}`).send(withNotes('')).expect(200)
      expect((await render(plain.id)).hash).toBe(info.hash)
    })

    it('rejects too many or too long notes', async () => {
      const r = await A.agent.post(api).send(withNotes(Array.from({ length: 9 }, (_, i) => `Point ${i}`).join('\n'))).expect(400)
      expect(Object.keys(r.body.error.fields).join(' ')).toMatch(/descriptions\.0\.notes/)
      await A.agent.post(api).send(withNotes('x'.repeat(121))).expect(400)
    })

    it('create: one point per line, blank lines dropped; the image data and Preview carry them', async () => {
      q = (await A.agent.post(api).send(withNotes('  Both days \n\n2 photographers ', { extraEvents: [extra({ descriptions: [{ label: 'Drone', quantity: 1, notes: ['Evening only'] }] })] })).expect(201)).body
      expect(q.descriptions[0].notes).toEqual(['Both days', '2 photographers'])
      expect(q.extraEvents[0].descriptions[0].notes).toEqual(['Evening only'])
      const d = (await render(q.id)).data
      expect(d.descriptions[0]).toMatchObject({ label: 'Candid photography', notes: ['Both days', '2 photographers'] })
      expect(d.events[1].descriptions[0]).toMatchObject({ label: 'Drone', notes: ['Evening only'] })
      const p = (await A.agent.post(`${api}/preview`).send(withNotes('Both days')).expect(200)).body
      expect(p.descriptions[0].notes).toEqual(['Both days'])
    })

    it('a change to a note is a change to the quotation: the next image is a new version; putting it back matches the old one', async () => {
      const first = await generate(q.id)
      expect(first.currentVersion).toBe(1)
      const before = (await render(q.id)).hash
      const edit = (notes: string, drone: string[]) =>
        A.agent.put(`${api}/${q.id}`).send(withNotes(notes, { descriptions: [{ id: q.descriptions[0].id, label: 'Candid photography', quantity: 1, notes }], extraEvents: [extra({ descriptions: [{ label: 'Drone', quantity: 1, notes: drone }] })] })).expect(200)
      const edited = (await edit('Both days\nThree photographers', ['Evening only'])).body as Cq
      expect(edited.changedSinceVersion).toBe(true)
      expect((await render(q.id)).hash).not.toBe(before)
      const back = (await edit('Both days\n2 photographers', ['Evening only'])).body as Cq
      expect(back.changedSinceVersion).toBe(false)
      expect((await render(q.id)).hash).toBe(before)
    })

    it('Duplicate copies the notes of every event', async () => {
      const copy = (await A.agent.post(`${api}/${q.id}/duplicate`).expect(201)).body as typeof q
      expect(copy.descriptions[0].notes).toEqual(['Both days', '2 photographers'])
      expect(copy.extraEvents[0].descriptions[0].notes).toEqual(['Evening only'])
    })
  })
})
