import './face-people-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// The People page learns from the guests it has already found: the faces it is sure about are kept (guest
// photos only) and used to find the rest of that guest's photos. No face model runs here: faces are given
// as numbers. face(spot, n) and face(spot, m) are |n - m| apart; two different spots are about 0.85 apart.

const face = (spot: number, nudge = 0) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  out.writeFloatLE(nudge, 127 * 4)
  return out.toString('base64')
}
/** Each face of a photo is in its own place, like faces in a real photo. */
const boxOf = (k: number) => [0.04 + k * 0.32, 0.2, 0.28, 0.4]
/** A face nobody registered, standing before the guest's face so that it is in another place. */
const STRANGER = face(90)
const second = (descriptor: string) => [STRANGER, descriptor]

describe('Face Recognition: learning from a guest’s found photos', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let project: { id: string }
  let code: string
  const photos: string[] = []
  const ids: Record<string, string> = {}
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const add = (i: number, faces: string[]) => A.agent.post(fr('/people/photo')).send({ photoId: photos[i], aspect: 1.33, faces: faces.map((descriptor, k) => ({ box: boxOf(k), descriptor })) })
  const detail = async (name: string) => (await A.agent.get(fr(`/people/${ids[name]}`)).expect(200)).body.photos.map((p: { photoId: string; doubtful: boolean }) => [photos.indexOf(p.photoId), p.doubtful])
  const picture = () => sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 150, b: 120 } } }).jpeg().toBuffer()

  async function guest(name: string, phone: string, spot: number) {
    await pub()
      .post(`/api/v1/public/face/${code}/register`)
      .field('name', name)
      .field('phone', phone)
      .field('consent', 'true')
      .field('deviceId', `device-${name.toLowerCase()}-aaaaaaaaaaaa`)
      .attach('selfie', await picture(), 'me.jpg')
      .expect(201)
    ids[name] = (await prisma.faceGuest.findFirstOrThrow({ where: { name } })).id
    await A.agent.post(fr('/people/selfie')).send({ guestId: ids[name], descriptor: face(spot, 0) }).expect(200)
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app) // VIP
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body
    for (let i = 0; i < 6; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 40, g: 90, b: 90 } } }).png().toBuffer()
      photos.push((await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', png, `P${i}.png`).expect(201)).body.id)
    }
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    code = dto.code
    await A.agent.put(fr()).send({ ...dto.setup, enabled: true }).expect(200)
  })
  afterAll(async () => {
    restoreFaceFlag()
    delete process.env.FACE_PEOPLE_ENABLED
    await app?.close()
  })

  it('a photo of the guest found earlier helps find another look of them, but a guess does not feed the next guess', async () => {
    await guest('Ravi', '98400 10001', 60)
    // Sure by the registration photo: its face is kept.
    const first = (await add(0, [face(60, 0.45)]).expect(200)).body
    expect(first).toEqual({ ok: true, taken: [0], learned: 1, added: 1 })
    expect(await detail('Ravi')).toEqual([[0, false]])
    expect(await prisma.faceMatch.count({ where: { descriptor: { not: null } } })).toBe(1)
    // 0.80 from the registration photo is too far; 0.35 from the face found in photo 0 is close enough.
    const second = (await add(1, [face(60, 0.8), face(70, 0)]).expect(200)).body
    expect(second).toEqual({ ok: true, taken: [0], learned: 0, added: 1 })
    expect(await detail('Ravi')).toEqual([[0, false], [1, false]])
    // That one was found through photo 0, not through the registration photo, so it is not used as a guide itself.
    const third = (await add(2, [face(60, 1.15)]).expect(200)).body
    expect(third).toMatchObject({ taken: [], added: 0 })
    expect(await detail('Ravi')).toEqual([[0, false], [1, false]])
    // Nothing is kept about the other face.
    expect(await prisma.faceMatch.count()).toBe(2)
  })

  it('photos read earlier are looked at again: the same photo can be sent twice', async () => {
    await guest('Sara', '98400 10002', 61)
    // The look-alike photo comes first and is missed...
    const missed = (await add(3, [face(61, 0.8)]).expect(200)).body
    expect(missed).toMatchObject({ taken: [], added: 0 })
    expect(await detail('Sara')).toEqual([])
    // ...then a photo that is clearly her turns up...
    await add(4, [face(61, 0.45)]).expect(200)
    // ...and looking at the first again finds her.
    const again = (await add(3, [face(61, 0.8)]).expect(200)).body
    expect(again).toEqual({ ok: true, taken: [0], learned: 0, added: 1 })
    expect(await detail('Sara')).toEqual([[3, false], [4, false]])
    // Sending it a third time changes nothing.
    expect((await add(3, [face(61, 0.8)]).expect(200)).body).toMatchObject({ taken: [0], added: 0 })
    expect(await prisma.faceMatch.count({ where: { faceGuestId: ids.Sara } })).toBe(2)
    // "All" lists every photo of the chosen folders, to look at them again; the normal list is empty.
    const normal = (await A.agent.get(fr('/people')).expect(200)).body
    const all = (await A.agent.get(fr('/people?all=1')).expect(200)).body
    expect(normal.pending.length).toBeLessThan(all.pending.length)
    expect(all.pending).toHaveLength(6)
  })

  it('a "please check" photo becomes sure when it looks like their other photos', async () => {
    await guest('Tej', '98400 10003', 62)
    await add(0, second(face(62, 0.53))).expect(200)
    expect(await detail('Tej')).toEqual([[0, true]])
    await add(1, second(face(62, 0.4))).expect(200)
    const again = (await add(0, second(face(62, 0.53))).expect(200)).body
    // Face 0 is Ravi's (already his); face 1 is Tej's.
    expect(again).toMatchObject({ taken: [0, 1], added: 1 })
    expect(await detail('Tej')).toEqual([[0, false], [1, false]])
  })

  it('what the studio confirms is trusted, and "not this person" stays off', async () => {
    await guest('Uma', '98400 10004', 63)
    await add(2, second(face(63, 0.53))).expect(200)
    await add(3, second(face(63, 0.95))).expect(200)
    expect(await detail('Uma')).toEqual([[2, true]])
    // "Yes": the face is now a guide, though it was 0.53 from the registration photo. 0.95 is 0.42 from it.
    await A.agent.post(fr(`/people/${ids.Uma}/confirm`)).send({ photoIds: [photos[2]] }).expect(200)
    expect((await add(3, second(face(63, 0.95))).expect(200)).body).toMatchObject({ taken: [0, 1], added: 1 })
    expect(await detail('Uma')).toEqual([[2, false], [3, false]])
    // Told "not this person", the photo stays off however often it is looked at.
    await A.agent.delete(fr(`/people/${ids.Uma}/photos/${photos[3]}`)).expect(200)
    expect((await add(3, second(face(63, 0.95))).expect(200)).body).toMatchObject({ taken: [0], added: 0 })
    expect(await detail('Uma')).toEqual([[2, false]])
  })

  it('a photo with no faces is recorded as read and leaves every found photo as it was', async () => {
    const before = await prisma.faceMatch.findMany({ orderBy: { id: 'asc' } })
    expect(before.length).toBeGreaterThan(0)
    // Nothing to compare: nobody is found in it, and the guests' earlier photos stay as they were.
    expect((await add(5, []).expect(200)).body).toEqual({ ok: true, taken: [], learned: 0, added: 0 })
    const row = await prisma.facePeoplePhoto.findFirstOrThrow({ where: { photoId: photos[5] } })
    expect(row.faceCount).toBe(0)
    expect(row.seen.length).toBeGreaterThan(0) // read for every guest registered so far
    expect(await prisma.faceMatch.findMany({ orderBy: { id: 'asc' } })).toEqual(before)
    // The same photo can still be read later with a face in it.
    expect((await add(5, [face(61, 1.5)]).expect(200)).body).toMatchObject({ ok: true })
  })

  it('a guest’s faces are only used for that guest, and go with the guest', async () => {
    // Ravi's found faces do not pull in a face that is only like Sara's.
    expect((await add(5, [face(61, 1.5)]).expect(200)).body).toMatchObject({ taken: [], added: 0 })
    expect(await prisma.faceMatch.count({ where: { photoId: photos[5] } })).toBe(0)
    const kept = await prisma.faceMatch.count({ where: { faceGuestId: ids.Ravi, descriptor: { not: null } } })
    expect(kept).toBeGreaterThan(0)
    await A.agent.delete(fr(`/guests/${ids.Ravi}`)).expect(204)
    expect(await prisma.faceMatch.count({ where: { faceGuestId: ids.Ravi } })).toBe(0)
    await A.agent.delete(fr()).expect(204)
    expect(await prisma.faceMatch.count()).toBe(0)
  })
})
