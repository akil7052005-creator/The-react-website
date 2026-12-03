import { Injectable, Logger } from '@nestjs/common'
import type { FaceEvent, Prisma } from '@prisma/client'
import {
  addToMean,
  assignFaces,
  closestGuest,
  meanDescriptor,
  type FaceGuestStatus,
  type FacePeopleDto,
  type FacePeopleScan,
  type FacePeopleSelfie,
  type FacePersonDetailDto,
  type FacePersonDto,
  type FacePersonUpdate,
} from '@weddyzone/shared'
import archiver from 'archiver'
import type { Response } from 'express'
import { extname } from 'node:path'
import { badRequest, conflict, notFound } from '../common/errors'
import { fileUrls } from '../core/files.service'
import { StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { readAll } from '../selections/previews.service'
import { assertFaceAllowed, facePeopleOn } from './face-access'
import { FaceService } from './face.service'

// Face Recognition's People page (FACE_PEOPLE_ENABLED). The studio's browser finds the faces in each
// photo; here they are grouped, named (typed, or from a registered guest's selfie), corrected, and the
// guest's photo matches are kept in step so Review, Send and the private gallery work as before.

type Tx = Prisma.TransactionClient

const toBytes = (d: ArrayLike<number>) => {
  const out = Buffer.alloc(d.length * 4)
  for (let i = 0; i < d.length; i++) out.writeFloatLE(d[i], i * 4)
  return out
}
const toNumbers = (b: Uint8Array) => {
  const buf = Buffer.from(b)
  return Array.from({ length: buf.length / 4 }, (_, i) => buf.readFloatLE(i * 4))
}
const fromBase64 = (s: string) => toNumbers(Buffer.from(s, 'base64'))

@Injectable()
export class FacePeopleService {
  private readonly log = new Logger('FacePeople')

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly faces: FaceService,
  ) {}

  /** The studio's own event; 404 unless the People page is switched on. */
  private async event(studioId: string, projectId: string) {
    if (!facePeopleOn()) throw notFound('Page')
    await assertFaceAllowed(this.prisma, studioId)
    const e = await this.prisma.faceEvent.findFirst({ where: { projectId, studioId, purgedAt: null, project: { deletedAt: null } }, include: { project: { include: { event: true } } } })
    if (!e) throw notFound('Face Recognition event')
    return e
  }

  private livePhotos(e: Pick<FaceEvent, 'projectId'>) {
    return this.prisma.photo.findMany({ where: { selectionId: e.projectId, deletedAt: null }, select: { id: true, fileId: true, thumbFileId: true }, orderBy: { position: 'asc' } })
  }

  private async groups(faceEventId: string, projectId: string, personId?: string) {
    const [rows, photos] = await Promise.all([
      this.prisma.facePerson.findMany({
        where: { faceEventId, ...(personId ? { id: personId } : {}) },
        include: { guest: { select: { name: true, status: true } }, faces: { select: { photoId: true, box: true } } },
        orderBy: { number: 'asc' },
      }),
      this.livePhotos({ projectId }),
    ])
    const byId = new Map(photos.map((p) => [p.id, p]))
    const size = (box: number[]) => box[2] * box[3]
    return rows.flatMap((r) => {
      const faces = r.faces.filter((f) => byId.has(f.photoId))
      if (!faces.length) return []
      const biggest = faces.reduce((a, b) => (size(b.box) > size(a.box) ? b : a))
      const cover = byId.get(biggest.photoId)!
      const photoIds = [...new Set(faces.map((f) => f.photoId))]
      const dto: FacePersonDto = {
        id: r.id,
        number: r.number,
        name: r.name,
        guestId: r.faceGuestId,
        guestName: r.guest?.name ?? null,
        guestStatus: (r.guest?.status as FaceGuestStatus | undefined) ?? null,
        photos: photoIds.length,
        cover: { thumbUrl: fileUrls.studio(cover.thumbFileId ?? cover.fileId), box: biggest.box },
      }
      return [{ dto, photos: photoIds.map((id) => ({ photoId: id, thumbUrl: fileUrls.studio(byId.get(id)!.thumbFileId ?? byId.get(id)!.fileId) })) }]
    })
  }

  async list(studioId: string, projectId: string): Promise<FacePeopleDto> {
    const e = await this.event(studioId, projectId)
    const [groups, read, toRead, guests] = await Promise.all([
      this.groups(e.id, e.projectId),
      this.prisma.facePeoplePhoto.findMany({ where: { faceEventId: e.id }, select: { photoId: true, faceCount: true } }),
      this.prisma.photo.findMany({ where: this.faces.scanWhere(e), select: { id: true, fileId: true }, orderBy: { position: 'asc' } }),
      this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { id: true, selfieKey: true, face: { select: { selfieKey: true } } } }),
    ])
    const done = new Set(read.map((r) => r.photoId))
    return {
      // Registered guests first, then the people in the most photos.
      people: groups.map((g) => g.dto).sort((a, b) => Number(Boolean(b.guestId)) - Number(Boolean(a.guestId)) || b.photos - a.photos || a.number - b.number),
      scanned: read.length,
      noFace: read.filter((r) => r.faceCount === 0).length,
      pending: toRead.filter((p) => !done.has(p.id)).map((p) => ({ photoId: p.id, url: fileUrls.studio(p.fileId) })),
      selfies: guests.filter((g) => g.face?.selfieKey !== g.selfieKey).map((g) => ({ guestId: g.id, url: `/api/v1/face-recognition/${e.projectId}/guests/${g.id}/selfie` })),
    }
  }

  /** Groups are changed one request at a time per event (two open tabs can't make doubles). */
  private change<T>(faceEventId: string, fn: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${faceEventId}))`
        return fn(tx)
      },
      { maxWait: 20_000, timeout: 60_000 },
    )
  }

  private async nextNumber(tx: Tx, faceEventId: string) {
    const last = await tx.facePerson.aggregate({ where: { faceEventId }, _max: { number: true } })
    return (last._max.number ?? 0) + 1
  }

  private async recentre(tx: Tx, personId: string) {
    const faces = await tx.facePersonFace.findMany({ where: { facePersonId: personId }, select: { descriptor: true } })
    if (!faces.length) await tx.facePerson.delete({ where: { id: personId } })
    else await tx.facePerson.update({ where: { id: personId }, data: { centroid: toBytes(meanDescriptor(faces.map((f) => toNumbers(f.descriptor)))) } })
  }

  /**
   * Keeps a guest's photo matches in step with their groups: new photos are added (one the studio
   * removed in Review stays removed); `gone` are photos just taken out of their groups.
   */
  private async syncGuest(tx: Tx, guestId: string, gone: string[] = []) {
    const faces = await tx.facePersonFace.findMany({ where: { person: { faceGuestId: guestId } }, select: { photoId: true } })
    const have = new Set(faces.map((f) => f.photoId))
    if (have.size) await tx.faceMatch.createMany({ data: [...have].map((photoId) => ({ faceGuestId: guestId, photoId, source: 'ai' })), skipDuplicates: true })
    const out = gone.filter((id) => !have.has(id))
    if (out.length) await tx.faceMatch.deleteMany({ where: { faceGuestId: guestId, source: 'ai', photoId: { in: out } } })
    const guest = await tx.faceGuest.findUnique({ where: { id: guestId }, select: { status: true } })
    if (guest?.status === 'WAITING' || guest?.status === 'MATCHED') {
      const n = await tx.faceMatch.count({ where: { faceGuestId: guestId, removed: false } })
      await tx.faceGuest.update({ where: { id: guestId }, data: { status: n ? 'MATCHED' : 'WAITING', searchedAt: new Date() } })
    }
  }

  /** One photo's faces: each joins the group it looks like, or starts a new one. Read once per photo. */
  async addPhoto(studioId: string, projectId: string, b: FacePeopleScan) {
    const e = await this.event(studioId, projectId)
    if (!(await this.prisma.photo.findFirst({ where: { ...this.faces.scanWhere(e), id: b.photoId }, select: { id: true } }))) throw notFound('Photo')
    await this.change(e.id, async (tx) => {
      if (await tx.facePeoplePhoto.findUnique({ where: { faceEventId_photoId: { faceEventId: e.id, photoId: b.photoId } } })) return
      const people = await tx.facePerson.findMany({ where: { faceEventId: e.id }, select: { id: true, centroid: true, faceGuestId: true, _count: { select: { faces: true } } }, orderBy: { number: 'asc' } })
      const found = b.faces.map((f) => ({ box: [...f.box, b.aspect], d: fromBase64(f.descriptor) }))
      if (found.some((f) => f.d.some((n) => !Number.isFinite(n)))) throw badRequest('Invalid face data')
      const target = assignFaces(
        people.map((p) => toNumbers(p.centroid)),
        found.map((f) => f.d),
      )
      let number = await this.nextNumber(tx, e.id)
      const guests = new Set<string>()
      for (const [i, f] of found.entries()) {
        const face = { photoId: b.photoId, box: f.box, descriptor: toBytes(f.d) }
        const p = target[i] === null ? null : people[target[i]!]
        if (!p) {
          await tx.facePerson.create({ data: { faceEventId: e.id, number: number++, centroid: toBytes(f.d), faces: { create: face } } })
          continue
        }
        await tx.facePersonFace.create({ data: { ...face, facePersonId: p.id } })
        await tx.facePerson.update({ where: { id: p.id }, data: { centroid: toBytes(addToMean(toNumbers(p.centroid), p._count.faces, f.d)) } })
        if (p.faceGuestId) guests.add(p.faceGuestId)
      }
      await tx.facePeoplePhoto.create({ data: { faceEventId: e.id, photoId: b.photoId, faceCount: found.length } })
      for (const g of guests) await this.syncGuest(tx, g)
    })
    return { ok: true }
  }

  /** A guest's selfie as read in the browser; their groups are named at once. */
  async selfie(studioId: string, projectId: string, b: FacePeopleSelfie) {
    const e = await this.event(studioId, projectId)
    const g = await this.prisma.faceGuest.findFirst({ where: { id: b.guestId, faceEventId: e.id }, select: { id: true, selfieKey: true } })
    if (!g) throw notFound('Guest')
    const data = { selfieKey: g.selfieKey, descriptor: b.descriptor ? toBytes(fromBase64(b.descriptor)) : null, checkedAt: new Date() }
    await this.prisma.faceGuestFace.upsert({ where: { faceGuestId: g.id }, create: { faceGuestId: g.id, ...data }, update: data })
    await this.link(e.id)
    return { ok: true }
  }

  /** Names groups that have no guest from the registered selfies. Groups the studio set by hand are left. */
  private async link(faceEventId: string) {
    return this.change(faceEventId, async (tx) => {
      const rows = await tx.faceGuestFace.findMany({ where: { guest: { faceEventId }, descriptor: { not: null } }, include: { guest: { select: { selfieKey: true } } } })
      const guests = rows.filter((r) => r.selfieKey === r.guest.selfieKey).map((r) => ({ id: r.faceGuestId, descriptor: toNumbers(r.descriptor!) }))
      if (!guests.length) return 0
      const people = await tx.facePerson.findMany({ where: { faceEventId, faceGuestId: null, noAuto: false }, select: { id: true, centroid: true } })
      const named = new Set<string>()
      let n = 0
      for (const p of people) {
        const guest = closestGuest(toNumbers(p.centroid), guests)
        if (!guest) continue
        await tx.facePerson.update({ where: { id: p.id }, data: { faceGuestId: guest.id } })
        named.add(guest.id)
        n++
      }
      for (const id of named) await this.syncGuest(tx, id)
      return n
    })
  }

  async linkGuests(studioId: string, projectId: string) {
    const e = await this.event(studioId, projectId)
    const linked = await this.link(e.id)
    this.log.log(`event ${e.id}: ${linked} groups named from selfies`)
    return { linked }
  }

  async detail(studioId: string, projectId: string, personId: string): Promise<FacePersonDetailDto> {
    const e = await this.event(studioId, projectId)
    const [g] = await this.groups(e.id, e.projectId, personId)
    if (!g) throw notFound('Person')
    return { person: g.dto, photos: g.photos }
  }

  private async person(tx: Tx, faceEventId: string, id: string) {
    const p = await tx.facePerson.findFirst({ where: { id, faceEventId } })
    if (!p) throw notFound('Person')
    return p
  }

  private async photoIdsOf(tx: Tx, personId: string) {
    return (await tx.facePersonFace.findMany({ where: { facePersonId: personId }, select: { photoId: true } })).map((f) => f.photoId)
  }

  async update(studioId: string, projectId: string, personId: string, b: FacePersonUpdate) {
    const e = await this.event(studioId, projectId)
    await this.change(e.id, async (tx) => {
      const p = await this.person(tx, e.id, personId)
      const guestChanged = b.guestId !== undefined && b.guestId !== p.faceGuestId
      if (guestChanged && b.guestId && !(await tx.faceGuest.findFirst({ where: { id: b.guestId, faceEventId: e.id }, select: { id: true } }))) throw notFound('Guest')
      await tx.facePerson.update({ where: { id: p.id }, data: { ...(b.name !== undefined ? { name: b.name } : {}), ...(guestChanged ? { faceGuestId: b.guestId, noAuto: true } : {}) } })
      if (!guestChanged) return
      if (p.faceGuestId) await this.syncGuest(tx, p.faceGuestId, await this.photoIdsOf(tx, p.id))
      if (b.guestId) await this.syncGuest(tx, b.guestId)
    })
    return this.detail(studioId, projectId, personId)
  }

  /** "Not this person": the face moves to its own new group. */
  async removePhoto(studioId: string, projectId: string, personId: string, photoId: string) {
    const e = await this.event(studioId, projectId)
    await this.change(e.id, async (tx) => {
      const p = await this.person(tx, e.id, personId)
      const faces = await tx.facePersonFace.findMany({ where: { facePersonId: p.id, photoId } })
      if (!faces.length) throw notFound('Photo')
      if ((await tx.facePersonFace.count({ where: { facePersonId: p.id, photoId: { not: photoId } } })) === 0) throw conflict('This is their only photo. Merge them with another person, or leave them as they are.')
      const split = await tx.facePerson.create({ data: { faceEventId: e.id, number: await this.nextNumber(tx, e.id), noAuto: true, centroid: toBytes(meanDescriptor(faces.map((f) => toNumbers(f.descriptor)))) } })
      await tx.facePersonFace.updateMany({ where: { id: { in: faces.map((f) => f.id) } }, data: { facePersonId: split.id } })
      await this.recentre(tx, p.id)
      if (p.faceGuestId) await this.syncGuest(tx, p.faceGuestId, [photoId])
    })
    return this.detail(studioId, projectId, personId)
  }

  /** Two groups are the same person: `fromId` joins `personId`. */
  async merge(studioId: string, projectId: string, personId: string, fromId: string) {
    const e = await this.event(studioId, projectId)
    if (personId === fromId) throw badRequest('Choose a different person')
    await this.change(e.id, async (tx) => {
      const into = await this.person(tx, e.id, personId)
      const from = await this.person(tx, e.id, fromId)
      if (into.faceGuestId && from.faceGuestId && into.faceGuestId !== from.faceGuestId) throw conflict('These two belong to different guests. Remove one guest first.')
      const guestId = into.faceGuestId ?? from.faceGuestId
      await tx.facePersonFace.updateMany({ where: { facePersonId: from.id }, data: { facePersonId: into.id } })
      await tx.facePerson.delete({ where: { id: from.id } })
      await tx.facePerson.update({ where: { id: into.id }, data: { name: into.name || from.name, faceGuestId: guestId, noAuto: into.noAuto || from.noAuto } })
      await this.recentre(tx, into.id)
      if (guestId) await this.syncGuest(tx, guestId)
    })
    return this.detail(studioId, projectId, personId)
  }

  /** One person's photos as a ZIP, named after the studio's own file names where known. */
  async zip(studioId: string, projectId: string, personId: string, res: Response) {
    const e = await this.event(studioId, projectId)
    const { person } = await this.detail(studioId, projectId, personId)
    const photos = await this.prisma.photo.findMany({
      where: { selectionId: e.projectId, deletedAt: null, id: { in: await this.photoIdsOf(this.prisma, personId) } },
      include: { file: true },
      orderBy: { position: 'asc' },
    })
    const label = person.guestName || person.name || `Person-${person.number}`
    const safe = label.replace(/[^\p{L}\p{M}\p{N}-]+/gu, '-').replace(/-+/g, '-') || 'photos'
    res.setHeader('Content-Type', 'application/zip')
    res.setHeader('Content-Disposition', `attachment; filename="photos.zip"; filename*=UTF-8''${encodeURIComponent(safe)}.zip`)
    const zip = archiver('zip', { store: true })
    zip.on('error', () => res.destroy())
    zip.pipe(res)
    let n = 0
    for (const p of photos) {
      const stream = await this.storage.open(p.file.storageKey)
      if (!stream) continue
      const base = (p.originalName ?? 'photo').replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]+/g, '-')
      zip.append(await readAll(stream), { name: `${String(++n).padStart(3, '0')}-${base}${extname(p.file.storageKey) || '.jpg'}` })
    }
    await zip.finalize()
  }
}
