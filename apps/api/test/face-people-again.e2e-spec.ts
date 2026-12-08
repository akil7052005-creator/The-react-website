import './face-people-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { FACE_MORE_AGAIN_MAX, FACE_MORE_MAX, lookFromRegions } from '@weddyzone/shared'
import sharp from 'sharp'
import request from 'supertest'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Look again (the second step after Find guests). It compares a face with ALL of the guest's found photos (up to
// FACE_MORE_AGAIN_MAX, spread over all of them; Find guests uses FACE_MORE_MAX), and where a face is not clear it
// may give the photo to the guest by what they wear: a "possible match" that waits for the studio. No face model
// runs here: faces are given as numbers (see face-people-learn for the idea).

/** A face: `parts` are [place in the 128 numbers, value]; the distance between two faces is the length of the difference. */
const vec = (parts: [number, number][]) => {
  const out = Buffer.alloc(128 * 4)
  for (const [i, v] of parts) out.writeFloatLE(v, i * 4)
  return out.toString('base64')
}
const SELFIE = [[61, 0.6]] as [number, number][]
const pixels = (rgb: number[]) => Array.from({ length: 144 }, () => [...rgb, 255]).flat()
/** What someone wears, as the browser measures it (base64). */
const wearing = (clothes: number[], hair = [10, 10, 10]) => Buffer.from(lookFromRegions(pixels(hair), pixels(clothes))!).toString('base64')
const RED = [200, 30, 40]
const BLUE = [30, 60, 200]
const GREEN = [40, 160, 60]
const boxOf = (k: number) => [0.04 + k * 0.32, 0.2, 0.28, 0.4]

describe('Face Recognition: Look again', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let project: { id: string }
  let code: string
  let meena: string
  const photos: string[] = []
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  type Face = { descriptor: string; look?: string; low?: boolean }
  const send = (i: number, faces: Face[], again?: boolean) =>
    A.agent.post(fr('/people/photo')).send({ photoId: photos[i], aspect: 1.33, ...(again ? { again: true } : {}), faces: faces.map((f, k) => ({ box: boxOf(k), ...f })) })
  const detail = async () => (await A.agent.get(fr(`/people/${meena}`)).expect(200)).body.photos as { photoId: string; doubtful: boolean; basis: string; again: boolean }[]
  const row = (i: number) => prisma.faceMatch.findFirst({ where: { faceGuestId: meena, photoId: photos[i] } })

  // Twenty of Meena's sure photos, each a different look of her, all within 0.48 of her registration photo.
  // Ranked by that distance, the one in place 7 (0.40, the 8th) is the only one with a part in place 100.
  const SPECIAL = 7
  const distanceOf = (rank: number) => (rank < SPECIAL ? 0.28 + 0.01 * rank : rank === SPECIAL ? 0.4 : 0.41 + 0.005 * (rank - SPECIAL - 1))
  const found = (rank: number) => vec(rank === SPECIAL ? [...SELFIE, [100, 0.4]] : [...SELFIE, [127, distanceOf(rank)]])
  /** Far from her registration photo (0.587), but 0.43 from the special photo: only that one can vouch for it. */
  const TARGET = vec([...SELFIE, [100, 0.4], [90, 0.43]])
  const FIRST_NEW = 20

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app) // VIP
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 5 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Edited' }).expect(201)).body
    for (let i = 0; i < 26; i++) {
      const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 9, g: 90, b: 90 } } }).png().toBuffer()
      photos.push((await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', png, `P${i}.png`).expect(201)).body.id)
    }
    const dto = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body
    code = dto.code
    await A.agent.put(fr()).send({ ...dto.setup, enabled: true }).expect(200)
    const selfie = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 150, b: 120 } } }).jpeg().toBuffer()
    await pub()
      .post(`/api/v1/public/face/${code}/register`)
      .field('name', 'Meena')
      .field('phone', '98400 10001')
      .field('consent', 'true')
      .field('deviceId', 'device-meena-aaaaaaaaaaaa')
      .attach('selfie', selfie, 'me.jpg')
      .expect(201)
    meena = (await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Meena' } })).id
    await A.agent.post(fr('/people/selfie')).send({ guestId: meena, descriptor: vec(SELFIE) }).expect(200)
    // Find guests: her twenty photos, each read with what she wears (red).
    for (let rank = 0; rank < FIRST_NEW; rank++) await send(rank, [{ descriptor: found(rank), look: wearing(RED) }]).expect(200)
  })
  afterAll(async () => {
    restoreFaceFlag()
    delete process.env.FACE_PEOPLE_ENABLED
    await app?.close()
  })

  it('Find guests keeps what she wears with each sure photo, and never matches by clothes', async () => {
    expect(FACE_MORE_AGAIN_MAX).toBeGreaterThan(FIRST_NEW)
    expect(FACE_MORE_MAX).toBeLessThan(FIRST_NEW)
    expect(await prisma.faceMatch.count({ where: { faceGuestId: meena, doubtful: false, look: { not: null }, basis: 'face' } })).toBe(FIRST_NEW)
    // A small blurry face in her red, far from her face: without "again" it is nobody.
    const r = (await send(22, [{ descriptor: vec([...SELFIE, [5, 0.7]]), look: wearing(RED), low: true }]).expect(200)).body
    expect(r).toEqual({ ok: true, taken: [], learned: 0, added: 0 })
    expect(await row(22)).toBeNull()
  })

  it('compares with all of her found photos, not just the 16 Find guests uses', async () => {
    // Find guests: the special photo is one of the four left out of the 16, so the face is nobody.
    expect(await (await send(FIRST_NEW, [{ descriptor: TARGET }])).body).toMatchObject({ taken: [], added: 0 })
    expect(await row(FIRST_NEW)).toBeNull()
    // Look again: all twenty are compared with, and the special one vouches for it.
    const r = (await send(FIRST_NEW, [{ descriptor: TARGET }], true).expect(200)).body
    expect(r).toMatchObject({ taken: [0], added: 1, byLook: 0 })
    expect(await detail()).toContainEqual(expect.objectContaining({ photoId: photos[FIRST_NEW], doubtful: false, basis: 'face', again: true }))
    // Photos found by Find guests are not marked as found by Look again.
    expect(await detail()).toContainEqual(expect.objectContaining({ photoId: photos[0], doubtful: false, basis: 'face', again: false }))
  })

  it('a face that is not clear is given to her by what she wears: a "possible match", not sure', async () => {
    const other = { descriptor: vec([[3, 0.6]]), look: wearing(BLUE) }
    const blurry = { descriptor: vec([...SELFIE, [5, 0.7]]), look: wearing(RED), low: true }
    const r = (await send(21, [other, blurry], true).expect(200)).body
    expect(r).toEqual({ ok: true, taken: [], learned: 0, added: 0, byLook: 1 })
    const made = await row(21)
    expect(made).toMatchObject({ doubtful: true, basis: 'look', again: true, source: 'ai', removed: false })
    expect(made!.box.slice(0, 2)).toEqual([expect.closeTo(0.36, 5), 0.2]) // the second face's box
    // It shows up under "please check" with its label, and is not one of her sure photos.
    expect(await detail()).toContainEqual(expect.objectContaining({ photoId: photos[21], doubtful: true, basis: 'look', again: true }))
    const people = (await A.agent.get(fr('/people')).expect(200)).body.guests[0]
    expect(people).toMatchObject({ photos: FIRST_NEW + 1, doubtful: 1 })
    // Looking again at the same photo changes nothing.
    expect((await send(21, [other, blurry], true).expect(200)).body).toMatchObject({ byLook: 0 })
    expect(await prisma.faceMatch.count({ where: { faceGuestId: meena, photoId: photos[21] } })).toBe(1)
  })

  it('needs her clothes to match, a clear difference from the others in the photo, and a face that could be hers', async () => {
    // Other clothes.
    expect((await send(22, [{ descriptor: vec([...SELFIE, [5, 0.7]]), look: wearing(GREEN), low: true }], true).expect(200)).body).toMatchObject({ byLook: 0 })
    // Everyone in the photo wears the same red: it could be anybody.
    expect((await send(23, [{ descriptor: vec([...SELFIE, [5, 0.7]]), look: wearing(RED) }, { descriptor: vec([[7, 0.6]]), look: wearing(RED) }], true).expect(200)).body).toMatchObject({ byLook: 0 })
    // A face as unlike hers as anyone's, whatever they wear.
    expect((await send(24, [{ descriptor: vec([[5, 0.6], [6, 0.6]]), look: wearing(RED), low: true }], true).expect(200)).body).toMatchObject({ byLook: 0 })
    // No look read (clothes out of the picture).
    expect((await send(25, [{ descriptor: vec([...SELFIE, [5, 0.7]]), low: true }], true).expect(200)).body).toMatchObject({ byLook: 0 })
    for (const i of [22, 23, 24, 25]) expect(await row(i)).toBeNull()
  })

  it('the studio’s "Yes" makes it hers, and it is still not used to recognise her face', async () => {
    await A.agent.post(fr(`/people/${meena}/confirm`)).send({ photoIds: [photos[21]] }).expect(200)
    expect(await row(21)).toMatchObject({ doubtful: false, confirmed: true, basis: 'look' })
    // The label goes once she is confirmed; "not this person" works as for any other photo.
    await A.agent.delete(fr(`/people/${meena}/photos/${photos[21]}`)).expect(200)
    expect(await row(21)).toMatchObject({ removed: true })
    // Looking again does not bring it back.
    expect((await send(21, [{ descriptor: vec([...SELFIE, [5, 0.7]]), look: wearing(RED), low: true }], true).expect(200)).body).toMatchObject({ byLook: 0 })
  })

  it('a sure photo read before looks were kept gets its look when it is read again', async () => {
    // Photo 22 has nobody yet; give her a sure face without a look, then read it again with one.
    await send(22, [{ descriptor: vec([...SELFIE, [127, 0.3]]) }]).expect(200)
    expect((await row(22))!.look).toBeNull()
    await send(22, [{ descriptor: vec([...SELFIE, [127, 0.3]]), look: wearing(RED) }], true).expect(200)
    expect((await row(22))!.look).not.toBeNull()
    expect(await row(22)).toMatchObject({ doubtful: false, basis: 'face' })
  })

  it('refuses a wrong look', async () => {
    await send(0, [{ descriptor: vec(SELFIE), look: 'AAAA' }], true).expect(400)
    await A.agent.post(fr('/people/photo')).send({ photoId: photos[0], aspect: 1.33, again: 'yes', faces: [] }).expect(400)
  })
})
