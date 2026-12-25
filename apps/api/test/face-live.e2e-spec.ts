import './face-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import sharp from 'sharp'
import request from 'supertest'
import { signedPath } from '../src/face-recognition/face-access'
import { restoreFaceFlag } from './face-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'

// Face Recognition's guest link: every guest gets their private page when they register. With the event's live gallery
// switch on (the default for a new event) it shows only the surest photos until the studio has reviewed them; with it
// off it says the photos are not ready yet. Matches are seeded directly (the matching itself is in face-people*.e2e-spec.ts).

const DEVICE = 'device-aaaaaaaaaaaaaaaa'
const solid = (r: number, g: number, b: number) => sharp({ create: { width: 320, height: 240, channels: 3, background: { r, g, b } } }).png().toBuffer()

describe('Face Recognition: live gallery', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp
  let B: SignedUp
  let project: { id: string }
  let code: string
  let photo: Record<string, string>
  const pub = () => request(app.getHttpServer())
  const fr = (path = '') => `/api/v1/face-recognition/${project.id}${path}`
  const gallery = (token: string) => `/api/v1/public/face-gallery/${token}`
  let selfie: Buffer
  const register = (fields: Record<string, string>) => {
    const r = pub().post(`/api/v1/public/face/${code}/register`)
    for (const [k, v] of Object.entries({ deviceId: DEVICE, consent: 'true', ...fields })) r.field(k, v)
    return r.attach('selfie', selfie, 'selfie.jpg')
  }
  const setup = async () => (await A.agent.get(fr()).expect(200)).body.setup
  /** Saves the event's setup with these changes (the whole setup is sent, as the page does). */
  const save = async (change: Record<string, unknown>) => {
    const now = await setup()
    const res = await A.agent.put(fr()).send({ ...now, ...change })
    expect(res.status).toBe(200)
  }

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    selfie = await solid(220, 20, 20)
    A = await signup(app) // VIP
    B = await signup(app) // VIP
    project = (await A.agent.post('/api/v1/selections/details').send({ customerName: 'Meena & Arun', customerPhone: '98400 12345', eventName: 'Wedding', quota: 20 }).expect(201)).body
    const folder = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Live' }).expect(201)).body
    const up = async (n: number) => {
      const buf = await solid(10 + n * 25, 200 - n * 20, 40 + n * 10)
      return (await A.agent.post(`/api/v1/selections/${project.id}/photos`).field('folderId', folder.id).attach('file', buf, `p${n}.png`).expect(201)).body.id as string
    }
    photo = {}
    for (const [n, name] of ['strong', 'edge', 'close', 'far', 'doubt', 'look', 'gone', 'yes'].entries()) photo[name] = await up(n)
    code = (await A.agent.post('/api/v1/face-recognition/events').send({ projectId: project.id }).expect(201)).body.code
    await save({ enabled: true })
  })
  afterAll(async () => {
    restoreFaceFlag()
    await new Promise((r) => setTimeout(r, 300))
    await app?.close()
  })

  it('is on for a new event: the registration page says so, and the guest gets their private link at once', async () => {
    expect((await setup()).liveGallery).toBe(true)
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.live).toBe(true)
    const first = (await register({ name: 'Priya', phone: '98400 11111' }).expect(201)).body
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Priya' } })
    expect(first.galleryUrl).toMatch(/\/p\/[A-Za-z0-9_-]{22,}$/)
    expect(first.galleryUrl.endsWith(`/p/${g.galleryToken}`)).toBe(true)
    // The link works before any photo is found, and shows a photo as soon as one clearly shows the guest: no review needed.
    expect((await pub().get(gallery(g.galleryToken)).expect(200)).body).toMatchObject({ live: true, photos: [] })
    await prisma.faceMatch.create({ data: { faceGuestId: g.id, photoId: photo.strong, basis: 'aura', similarity: 0.9, source: 'ai' } })
    await prisma.faceGuest.update({ where: { id: g.id }, data: { status: 'MATCHED' } })
    const found = (await pub().get(gallery(g.galleryToken)).expect(200)).body
    expect(found.live).toBe(true)
    expect(found.photos).toHaveLength(1)
  })

  it('only the studio of the event can turn it off, and a save from a page that does not know it leaves it as it is', async () => {
    const before = await setup()
    await B.agent.put(fr()).send({ ...before, liveGallery: false }).expect(404)
    expect((await setup()).liveGallery).toBe(true)
    await save({ liveGallery: false })
    expect((await setup()).liveGallery).toBe(false)
    await save({ liveGallery: true })
    expect((await setup()).liveGallery).toBe(true)
    const { liveGallery: _ignored, ...oldPage } = await setup()
    await A.agent.put(fr()).send({ ...oldPage, welcomeMessage: 'Welcome!' }).expect(200)
    expect((await setup()).liveGallery).toBe(true)
  })

  it('a guest registering again gets the same link', async () => {
    const made = (await register({ name: 'Arun', phone: '98400 22222' }).expect(201)).body
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    expect(made.galleryUrl).toMatch(/\/p\/[A-Za-z0-9_-]{22,}$/)
    expect(made.galleryUrl.endsWith(`/p/${g.galleryToken}`)).toBe(true)
    const again = (await register({ name: 'Arun', phone: '98400 22222' }).expect(201)).body
    expect(again.updated).toBe(true)
    expect(again.galleryUrl).toBe(made.galleryUrl)
  })

  it('a guest the studio has not reviewed has a live page that shows only the surest photos', async () => {
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    const empty = (await pub().get(gallery(g.galleryToken)).expect(200)).body
    expect(empty).toMatchObject({ guestName: 'Arun', live: true, photos: [], zipUrl: null, expiresOn: null })

    const add = (name: string, data: Record<string, unknown>) => prisma.faceMatch.create({ data: { faceGuestId: g.id, photoId: photo[name], source: 'ai', ...data } as never })
    await add('strong', { basis: 'aura', similarity: 0.7 }) // well above sure: shown
    await add('edge', { basis: 'aura', similarity: 0.52 }) // sure, but not by enough to show unseen
    await add('close', { basis: 'face', distance: 0.33 }) // the standard engine, well inside: shown
    await add('far', { basis: 'face', distance: 0.46 }) // sure, but not by enough
    await add('doubt', { basis: 'aura', similarity: 0.9, doubtful: true }) // waits in "please check"
    await add('look', { basis: 'look', distance: 0.2, doubtful: true }) // found by what the guest wears
    await add('gone', { basis: 'aura', similarity: 0.9, removed: true })
    await add('yes', { basis: 'aura', similarity: 0.45, confirmed: true }) // the studio said yes
    await prisma.faceGuest.update({ where: { id: g.id }, data: { status: 'MATCHED' } })

    const live = (await pub().get(gallery(g.galleryToken)).expect(200)).body
    expect(live.live).toBe(true)
    expect(live.photos).toHaveLength(3)
    expect(live.zipUrl).toBeTruthy()
    const text = JSON.stringify(live)
    for (const secret of [project.id, photo.strong, photo.doubt, 'previews/']) expect(text).not.toContain(secret)
    // Its pictures open and its links are signed like any gallery's.
    const view = live.photos[0].viewUrl as string
    expect((await pub().get(view).expect(200)).headers['content-type']).toBe('image/jpeg')
    await pub().get(view.replace(/sig=[^&]+/, 'sig=forged')).expect(403)
    expect((await pub().get(live.photos[0].thumbUrl).expect(200)).headers['content-type']).toBe('image/jpeg')
    const zip = await pub().get(live.zipUrl).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => cb(null, Buffer.concat(chunks)))
    })
    expect((zip.body as Buffer).subarray(0, 2).toString()).toBe('PK')
    // A photo that is not shown yet cannot be fetched, even with a link signed correctly for its match id.
    const hidden = await prisma.faceMatch.findFirstOrThrow({ where: { faceGuestId: g.id, photoId: photo.edge } })
    await pub().get(signedPath(`${gallery(g.galleryToken)}/photos/${hidden.id}/view`)).expect(404)
    const shown = live.photos[0].viewUrl.match(/photos\/([^/]+)\/view/)![1]
    await pub().get(signedPath(`${gallery(g.galleryToken)}/photos/${shown}/view`)).expect(200)
  })

  it('a new photo found while the page is open simply appears the next time it asks', async () => {
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    const count = async () => (await pub().get(gallery(g.galleryToken)).expect(200)).body.photos.length
    expect(await count()).toBe(3)
    await prisma.faceMatch.update({ where: { faceGuestId_photoId: { faceGuestId: g.id, photoId: photo.edge } }, data: { similarity: 0.61 } })
    expect(await count()).toBe(4)
  })

  it('once the studio has reviewed the guest, they get what a gallery always shows: every sure photo, no longer "live"', async () => {
    const g = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    await A.agent.post(fr(`/guests/${g.id}/reviewed`)).expect(200)
    const done = (await pub().get(gallery(g.galleryToken)).expect(200)).body
    expect(done.live).toBeUndefined()
    // strong, edge, close, far and the one the studio said yes to; not the doubtful, look-only or removed ones.
    expect(done.photos).toHaveLength(5)
  })

  it('switched off: every guest still has their link, an unreviewed one says the photos are not ready yet, a reviewed one keeps theirs', async () => {
    const reviewed = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Arun' } })
    const waiting = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Priya' } })
    await save({ liveGallery: false })
    expect((await pub().get(`/api/v1/public/face/${code}`).expect(200)).body.live).toBeUndefined()
    // A guest registering now still gets their link.
    expect((await register({ name: 'Ravi', phone: '98400 33333' }).expect(201)).body.galleryUrl).toMatch(/\/p\/[A-Za-z0-9_-]{22,}$/)
    const ravi = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Ravi' } })
    await prisma.faceMatch.create({ data: { faceGuestId: ravi.id, photoId: photo.strong, basis: 'aura', similarity: 0.9, source: 'ai' } })
    await prisma.faceGuest.update({ where: { id: ravi.id }, data: { status: 'MATCHED' } })
    // Priya has a sure photo too, but nobody has reviewed it: the page opens and shows none of it.
    for (const g of [ravi, waiting]) {
      const page = (await pub().get(gallery(g.galleryToken)).expect(200)).body
      expect(page).toMatchObject({ waiting: true, photos: [], zipUrl: null })
      expect(page.live).toBeUndefined()
    }
    // Nor can its pictures be fetched with a link signed for the match.
    const hidden = await prisma.faceMatch.findFirstOrThrow({ where: { faceGuestId: ravi.id } })
    await pub().get(signedPath(`${gallery(ravi.galleryToken)}/photos/${hidden.id}/view`)).expect(404)
    // The reviewed guest keeps everything, with neither flag.
    const kept = (await pub().get(gallery(reviewed.galleryToken)).expect(200)).body
    expect(kept.photos).toHaveLength(5)
    expect(kept.waiting).toBeUndefined()
    // Once the studio reviews Ravi, the same link shows his photo (and the page stops saying "not ready").
    await A.agent.post(fr(`/guests/${ravi.id}/reviewed`)).expect(200)
    const now = (await pub().get(gallery(ravi.galleryToken)).expect(200)).body
    expect(now.photos).toHaveLength(1)
    expect(now.waiting).toBeUndefined()
  })

  it('a guest can delete their data from their page', async () => {
    await save({ liveGallery: true })
    const ravi = await prisma.faceGuest.findFirstOrThrow({ where: { name: 'Ravi' } })
    expect((await pub().get(gallery(ravi.galleryToken)).expect(200)).body.guestName).toBe('Ravi')
    await pub().post(`${gallery(ravi.galleryToken)}/delete`).expect(204)
    expect(await prisma.faceGuest.findUnique({ where: { id: ravi.id } })).toBeNull()
    await pub().get(gallery(ravi.galleryToken)).expect(404)
  })

  it('a folder deleted after the setup does not stop the Live gallery switch from saving', async () => {
    const temp = (await A.agent.post(`/api/v1/selections/${project.id}/folders`).send({ name: 'Live photos' }).expect(201)).body
    await save({ scanFolderIds: [...(await setup()).scanFolderIds, temp.id] })
    expect((await setup()).scanFolderIds).toContain(temp.id)

    await A.agent.delete(`/api/v1/selections/${project.id}/folders/${temp.id}/with-photos`).expect(200)
    // The saved list still holds the deleted folder's id; the page is not given it, so what it sends back is saved.
    const stored = await prisma.faceEvent.findFirstOrThrow({ where: { projectId: project.id } })
    expect(stored.scanFolderIds).toContain(temp.id)
    expect((await setup()).scanFolderIds).not.toContain(temp.id)

    const on = (await setup()).liveGallery
    await save({ liveGallery: !on })
    expect((await setup()).liveGallery).toBe(!on)
    await save({ liveGallery: on })
    expect((await prisma.faceEvent.findFirstOrThrow({ where: { projectId: project.id } })).scanFolderIds).not.toContain(temp.id)

    // Another event's folder is still refused.
    const other = (await B.agent.post('/api/v1/selections/details').send({ customerName: 'Other', customerPhone: '98400 55555', eventName: 'Other' }).expect(201)).body
    const foreign = (await B.agent.post(`/api/v1/selections/${other.id}/folders`).send({ name: 'Theirs' }).expect(201)).body
    const now = await setup()
    const res = await A.agent.put(fr()).send({ ...now, scanFolderIds: [foreign.id] })
    expect(res.status).toBe(400)
    expect(res.body.error.message).toBe('Choose folders of this event')
  })
})
