import './face-people-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// The Accurate engine (beta) reads and compares faces in the studio's browser; the server only records the faces that
// are a guest's. No face model runs here: the browser's answer is given directly.

const boxOf = (k: number) => [0.04 + k * 0.32, 0.2, 0.28, 0.4]

describe('Face Recognition: the Accurate engine records what the browser found', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let project: { id: string }
  let code: string
  const photos: string[] = []
  const ids: Record<string, string> = {}
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const picture = () => sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 150, b: 120 } } }).jpeg().toBuffer()
  const detail = async (name: string) => (await A.agent.get(fr(`/people/${ids[name]}`)).expect(200)).body.photos.map((p: { photoId: string; doubtful: boolean }) => [photos.indexOf(p.photoId), p.doubtful])
  type Match = { guest: string; face?: number; similarity?: number; doubtful?: boolean }
  const send = (photo: number, guests: string[], matches: Match[], faces = matches.length) =>
    A.agent.post(fr('/people/accurate')).send({
      photoId: photos[photo],
      aspect: 1.33,
      guests: guests.map((g) => ids[g]),
      faces,
      matches: matches.map((m) => ({ guestId: ids[m.guest], box: boxOf(m.face ?? 0), similarity: m.similarity ?? 0.5, doubtful: m.doubtful ?? false })),
    })

  async function guest(name: string, phone: string) {
    await pub()
      .post(`/api/v1/public/face/${code}/register`)
      .field('name', name)
      .field('phone', phone)
      .field('consent', 'true')
      .field('deviceId', `device-${name.toLowerCase()}-aaaaaaaaaaaa`)
      .attach('selfie', await picture(), 'me.jpg')
      .expect(201)
    ids[name] = (await prisma.faceGuest.findFirstOrThrow({ where: { name } })).id
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body
    for (let i = 0; i < 4; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 40, g: 90, b: 90 } } }).png().toBuffer()
      photos.push((await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', png, `P${i}.png`).expect(201)).body.id)
    }
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    code = dto.code
    await A.agent.put(fr()).send({ ...dto.setup, enabled: true }).expect(200)
    await guest('Ravi', '98400 10001')
    await guest('Sara', '98400 10002')
  })
  afterAll(async () => {
    restoreFaceFlag()
    await app?.close()
  })

  it('records a sure face and a "please check" face, and marks the photo as read for everyone it was compared with', async () => {
    const r = (await send(0, ['Ravi', 'Sara'], [{ guest: 'Ravi', face: 0, similarity: 0.52 }, { guest: 'Sara', face: 1, similarity: 0.45, doubtful: true }], 3).expect(200)).body
    expect(r).toEqual({ ok: true, added: 1, maybe: 1, dropped: 0 })
    expect(await detail('Ravi')).toEqual([[0, false]])
    expect(await detail('Sara')).toEqual([[0, true]])
    const row = await prisma.facePeoplePhoto.findFirstOrThrow({ where: { photoId: photos[0] } })
    expect(row.faceCount).toBe(2)
    expect(row.seen).toHaveLength(2)
    const m = await prisma.faceMatch.findFirstOrThrow({ where: { faceGuestId: ids.Ravi } })
    expect(m).toMatchObject({ basis: 'aura', similarity: 0.52, doubtful: false, source: 'ai' })
    expect(m.descriptor).toBeNull() // no 128-number face: the standard engine never learns from these
    expect(m.box).toHaveLength(5)
  })

  it('looking again: a sure photo stays, a "please check" photo can become sure, nothing is added twice', async () => {
    const again = (await send(0, ['Ravi', 'Sara'], [{ guest: 'Ravi', face: 0 }, { guest: 'Sara', face: 1, similarity: 0.5 }]).expect(200)).body
    expect(again).toEqual({ ok: true, added: 1, maybe: 0, dropped: 0 })
    expect(await detail('Ravi')).toEqual([[0, false]])
    expect(await detail('Sara')).toEqual([[0, false]])
    expect(await prisma.faceMatch.count()).toBe(2)
    // A sure photo is not pulled back to "please check".
    await send(0, ['Ravi'], [{ guest: 'Ravi', face: 0, doubtful: true }]).expect(200)
    expect(await detail('Ravi')).toEqual([[0, false]])
  })

  it('a face that is already another guest’s for sure waits for the studio', async () => {
    const r = (await send(1, ['Ravi', 'Sara'], [{ guest: 'Ravi', face: 0, similarity: 0.6 }, { guest: 'Sara', face: 0, similarity: 0.45 }]).expect(200)).body
    expect(r).toMatchObject({ added: 1, maybe: 1 })
    expect(await detail('Ravi')).toEqual([[0, false], [1, false]])
    expect(await detail('Sara')).toEqual([[0, false], [1, true]])
  })

  it('"not this person" stays off however often the photo is looked at', async () => {
    await A.agent.delete(fr(`/people/${ids.Ravi}/photos/${photos[1]}`)).expect(200)
    expect(await detail('Ravi')).toEqual([[0, false]])
    const r = (await send(1, ['Ravi'], [{ guest: 'Ravi', face: 0, similarity: 0.7 }]).expect(200)).body
    expect(r).toMatchObject({ added: 0, maybe: 0 })
    expect(await detail('Ravi')).toEqual([[0, false]])
  })

  it('a photo with no guest in it is recorded as read', async () => {
    expect((await send(2, ['Ravi', 'Sara'], [], 4).expect(200)).body).toEqual({ ok: true, added: 0, maybe: 0, dropped: 0 })
    const row = await prisma.facePeoplePhoto.findFirstOrThrow({ where: { photoId: photos[2] } })
    expect(row.faceCount).toBe(0)
    expect(row.seen).toHaveLength(2)
  })

  it('lists the photos still to read against every registered guest when the engine is accurate', async () => {
    const a = (await A.agent.get(fr('/people?engine=accurate')).expect(200)).body
    expect(a.pending.map((p: { photoId: string }) => photos.indexOf(p.photoId))).toEqual([3])
    // A guest who registers later is not yet compared with the photos already read.
    await guest('Tej', '98400 10003')
    const b = (await A.agent.get(fr('/people?engine=accurate')).expect(200)).body
    expect(b.pending).toHaveLength(4)
    // Every guest's registration photos are listed to be read, not only those the standard engine could not.
    expect(b.selfies).toHaveLength(3)
    const all = (await A.agent.get(fr('/people?engine=accurate&all=1')).expect(200)).body
    expect(all.pending).toHaveLength(4)
  })

  it('refuses a guest or photo that is not this event’s, and a match for a guest that was not compared', async () => {
    const other = '00000000-0000-4000-8000-000000000000'
    await A.agent.post(fr('/people/accurate')).send({ photoId: photos[3], aspect: 1.33, guests: [other], faces: 0, matches: [] }).expect(400)
    await A.agent.post(fr('/people/accurate')).send({ photoId: other, aspect: 1.33, guests: [ids.Ravi], faces: 0, matches: [] }).expect(404)
    await send(3, ['Ravi'], [{ guest: 'Sara' }]).expect(400)
    await send(3, ['Ravi'], [{ guest: 'Ravi' }, { guest: 'Ravi', face: 1 }]).expect(400)
    // Not a valid request at all.
    await A.agent.post(fr('/people/accurate')).send({ photoId: photos[3], aspect: 1.33, guests: [ids.Ravi], faces: 0, matches: [{ guestId: ids.Ravi, box: [0, 0, 1], similarity: 2, doubtful: false }] }).expect(400)
    expect(await prisma.faceMatch.count({ where: { photoId: photos[3] } })).toBe(0)
  })

  it('matches made under the older, looser limits are judged by today’s limits when the photo is looked at again', async () => {
    // Photo 3 as an older version of the engine left it (it let in faces from 0.30 and called them sure from 0.36).
    const at = (guest: string, similarity: number, extra: Record<string, unknown> = {}) =>
      prisma.faceMatch.create({ data: { faceGuestId: ids[guest], photoId: photos[3], box: boxOf(0).concat(1.33), similarity, basis: 'aura', source: 'ai', doubtful: false, ...extra } })
    const loose = await at('Ravi', 0.45) // sure, but under 0.48
    const weak = await at('Sara', 0.33) // under "please check": not them
    const row = (id: string) => prisma.faceMatch.findUnique({ where: { id } })
    const r = (await send(3, ['Ravi', 'Sara'], [], 3).expect(200)).body
    expect(r).toEqual({ ok: true, added: 0, maybe: 1, dropped: 1 })
    expect(await row(loose.id)).toMatchObject({ doubtful: true })
    expect(await row(weak.id)).toBeNull()
    // The same look again changes nothing more.
    expect((await send(3, ['Ravi', 'Sara'], [], 3).expect(200)).body).toEqual({ ok: true, added: 0, maybe: 0, dropped: 0 })
    // A better reading of the same face in a later look makes it sure again.
    expect((await send(3, ['Ravi'], [{ guest: 'Ravi', face: 0, similarity: 0.62 }]).expect(200)).body).toMatchObject({ added: 1, dropped: 0 })
    expect(await row(loose.id)).toMatchObject({ doubtful: false, similarity: 0.62 })
    await prisma.faceMatch.delete({ where: { id: loose.id } })
  })

  it('what the studio decided is never changed by the stricter limits', async () => {
    const at = (guest: string, similarity: number, extra: Record<string, unknown>) =>
      prisma.faceMatch.create({ data: { faceGuestId: ids[guest], photoId: photos[3], box: boxOf(0).concat(1.33), similarity, basis: 'aura', source: 'ai', doubtful: false, ...extra } })
    const yes = await at('Ravi', 0.35, { doubtful: false, confirmed: true }) // the studio said "yes, this is them"
    const byHand = await at('Sara', 0.2, { source: 'manual' })
    const standard = await prisma.faceMatch.create({ data: { faceGuestId: ids.Sara, photoId: photos[2], box: boxOf(0).concat(1.33), similarity: 0.1, basis: 'face', source: 'ai', doubtful: false } })
    expect((await send(3, ['Ravi', 'Sara'], [], 3).expect(200)).body).toMatchObject({ maybe: 0, dropped: 0 })
    expect((await send(2, ['Ravi', 'Sara'], [], 3).expect(200)).body).toMatchObject({ maybe: 0, dropped: 0 })
    for (const m of [yes, byHand, standard]) expect(await prisma.faceMatch.findUnique({ where: { id: m.id } })).toMatchObject({ doubtful: m.doubtful })
    // A guest the studio has reviewed keeps their photos too.
    await prisma.faceMatch.delete({ where: { id: yes.id } })
    const loose = await at('Ravi', 0.45, { confirmed: false })
    await prisma.faceGuest.update({ where: { id: ids.Ravi }, data: { status: 'REVIEWED' } })
    expect((await send(3, ['Ravi'], [], 3).expect(200)).body).toMatchObject({ maybe: 0, dropped: 0 })
    expect(await prisma.faceMatch.findUnique({ where: { id: loose.id } })).toMatchObject({ doubtful: false })
    await prisma.faceGuest.update({ where: { id: ids.Ravi }, data: { status: 'MATCHED' } })
    await prisma.faceMatch.deleteMany({ where: { id: { in: [byHand.id, standard.id, loose.id] } } })
  })

  it('lists the faces the studio said "yes" to, for the Accurate engine to learn from', async () => {
    const list = async (path: string) => (await A.agent.get(fr(path)).expect(200)).body
    // Nothing is confirmed yet.
    expect((await list('/people?engine=accurate')).taught).toEqual([])
    // Photo 1 holds Sara as "please check" (box 0): the studio says yes.
    await A.agent.post(fr(`/people/${ids.Sara}/confirm`)).send({ photoIds: [photos[1]] }).expect(200)
    // A photo added by hand has no face to learn from.
    await prisma.faceMatch.create({ data: { faceGuestId: ids.Sara, photoId: photos[2], source: 'manual', doubtful: false, confirmed: true } })
    const accurate = await list('/people?engine=accurate')
    expect(accurate.taught).toEqual([{ guestId: ids.Sara, photoId: photos[1], box: [...boxOf(0), 1.33] }])
    // Only the Accurate engine is told (the standard engine's list is as it was).
    expect(await list('/people')).not.toHaveProperty('taught')
    await prisma.faceMatch.deleteMany({ where: { faceGuestId: ids.Sara, photoId: photos[2] } })
  })

  it('lists the faces the studio said "not this person" to, for the Accurate engine to refuse look-alikes of', async () => {
    const list = async (path: string) => (await A.agent.get(fr(path)).expect(200)).body
    // Photo 1 was taken from Ravi by the studio (box 0), earlier in this file.
    expect((await list('/people?engine=accurate')).rejected).toEqual([{ guestId: ids.Ravi, photoId: photos[1], box: [...boxOf(0), 1.33] }])
    // A photo added by hand and then removed has no face to learn from; the engine's own drops delete the row, so they never appear.
    await prisma.faceMatch.create({ data: { faceGuestId: ids.Ravi, photoId: photos[3], source: 'manual', removed: true } })
    expect((await list('/people?engine=accurate')).rejected).toHaveLength(1)
    // Only the Accurate engine is told.
    expect(await list('/people')).not.toHaveProperty('rejected')
    await prisma.faceMatch.deleteMany({ where: { faceGuestId: ids.Ravi, photoId: photos[3] } })
  })

  it('goes with the guest and the event', async () => {
    await A.agent.delete(fr(`/guests/${ids.Ravi}`)).expect(204)
    expect(await prisma.faceMatch.count({ where: { faceGuestId: ids.Ravi } })).toBe(0)
    await A.agent.delete(fr()).expect(204)
    expect(await prisma.faceMatch.count()).toBe(0)
  })
})
