import { Injectable, Logger } from '@nestjs/common'
import type { FaceEvent, FaceMatch, Prisma } from '@prisma/client'
import {
  allocateFaces,
  type FaceConfirm,
  type FaceCoverDto,
  type FaceGuestOriginalsDto,
  type FaceGuestPhotosDto,
  type FaceGuestStatus,
  type FaceOriginalDto,
  type FacePeopleDto,
  type FacePeopleFolders,
  type FacePeopleGuestDto,
  type FacePeopleScan,
  type FacePeopleSelfie,
} from '@weddyzone/shared'
import archiver from 'archiver'
import type { Response } from 'express'
import { extname } from 'node:path'
import { badRequest, notFound } from '../common/errors'
import { fileUrls } from '../core/files.service'
import { StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { readAll } from '../selections/previews.service'
import { assertFaceAllowed, facePeopleOn } from './face-access'
import { FaceService } from './face.service'

// Face Recognition's People page (FACE_PEOPLE_ENABLED). The studio's browser finds the faces in each
// photo; here they are compared with the guests who registered through the QR. A match is kept as the
// guest's photo ("sure", or "doubtful" until the studio says). Faces of anyone else are dropped at once:
// nothing about them is stored.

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

const photoSelect = { id: true, fileId: true, thumbFileId: true, originalName: true, originalSize: true, folder: true, relativePath: true, sha256: true } satisfies Prisma.PhotoSelect
type Photo = Prisma.PhotoGetPayload<{ select: typeof photoSelect }>

/** Two boxes of one photo around the same face: one's centre is inside the other. */
const sameFace = (a: number[], b: number[]) => b.length === 5 && Math.abs(a[0] + a[2] / 2 - (b[0] + b[2] / 2)) < a[2] / 2 && Math.abs(a[1] + a[3] / 2 - (b[1] + b[3] / 2)) < a[3] / 2

const thumbOf = (p: Photo) => fileUrls.studio(p.thumbFileId ?? p.fileId)
const original = (p: Photo): FaceOriginalDto => ({ photoId: p.id, originalName: p.originalName, folder: p.folder, size: p.originalSize, relativePath: p.relativePath, sha256: p.sha256 })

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

  /** The guests who can be looked for: those with a face read from the photo they registered with. */
  private async samples(db: Tx, faceEventId: string) {
    const rows = await db.faceGuest.findMany({ where: { faceEventId }, select: { id: true, selfieKey: true, face: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    return rows.flatMap((g) => {
      if (!g.face || g.face.selfieKey !== g.selfieKey) return []
      const descriptors = [g.face.descriptor, g.face.descriptor2].flatMap((d) => (d ? [toNumbers(d)] : []))
      return descriptors.length ? [{ id: g.id, key: g.selfieKey, descriptors }] : []
    })
  }

  /** The chosen folders' photos, split into those searched for every guest and those still to search. */
  private async progress(e: Pick<FaceEvent, 'id' | 'projectId' | 'scanFolderIds'>) {
    const [photos, read, guests] = await Promise.all([
      this.prisma.photo.findMany({ where: this.faces.scanWhere(e), select: photoSelect, orderBy: { position: 'asc' } }),
      this.prisma.facePeoplePhoto.findMany({ where: { faceEventId: e.id }, select: { photoId: true, seen: true } }),
      this.samples(this.prisma, e.id),
    ])
    const seen = new Map(read.map((r) => [r.photoId, new Set(r.seen)]))
    const pending = photos.filter((p) => {
      const s = seen.get(p.id)
      return !s || guests.some((g) => !s.has(g.key))
    })
    return { scanned: photos.length - pending.length, pending }
  }

  /** Every registered guest in the order they registered (their number), with their live photos. */
  private async guestRows(e: Pick<FaceEvent, 'id' | 'projectId'>) {
    const [guests, matches, photos] = await Promise.all([
      this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, include: { face: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.faceMatch.findMany({ where: { removed: false, guest: { faceEventId: e.id } } }),
      this.prisma.photo.findMany({ where: { selectionId: e.projectId, deletedAt: null }, select: photoSelect, orderBy: { position: 'asc' } }),
    ])
    const byId = new Map(photos.map((p, i) => [p.id, { p, i }]))
    const size = (box: number[]) => box[2] * box[3]
    const cover = (list: FaceMatch[]): FaceCoverDto | null => {
      const boxed = list.filter((m) => (m.box?.length ?? 0) === 5)
      if (!boxed.length) return null
      const biggest = boxed.reduce((a, b) => (size(b.box) > size(a.box) ? b : a))
      return { thumbUrl: thumbOf(byId.get(biggest.photoId)!.p), box: biggest.box }
    }
    return guests.map((g, i) => {
      const mine = matches.filter((m) => m.faceGuestId === g.id && byId.has(m.photoId)).sort((a, b) => byId.get(a.photoId)!.i - byId.get(b.photoId)!.i)
      const sure = mine.filter((m) => !m.doubtful)
      const unsure = mine.filter((m) => m.doubtful)
      const dto: FacePeopleGuestDto = {
        guestId: g.id,
        number: i + 1,
        name: g.name,
        phone: g.phone,
        status: g.status as FaceGuestStatus,
        photos: sure.length,
        doubtful: unsure.length,
        cover: cover(sure),
        doubtfulCover: cover(unsure),
        selfieUrl: `/api/v1/face-recognition/${e.projectId}/guests/${g.id}/selfie`,
        selfieUnclear: Boolean(g.face && g.face.selfieKey === g.selfieKey && !g.face.descriptor && !g.face.descriptor2),
      }
      return { dto, sure, mine, photo: (id: string) => byId.get(id)!.p }
    })
  }

  private async guestRow(e: Pick<FaceEvent, 'id' | 'projectId'>, guestId: string) {
    const row = (await this.guestRows(e)).find((r) => r.dto.guestId === guestId)
    if (!row) throw notFound('Guest')
    return row
  }

  async list(studioId: string, projectId: string): Promise<FacePeopleDto> {
    const e = await this.event(studioId, projectId)
    const [rows, progress, guests] = await Promise.all([
      this.guestRows(e),
      this.progress(e),
      this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { id: true, selfieKey: true, selfie2Key: true, face: { select: { selfieKey: true } } }, orderBy: { createdAt: 'asc' } }),
    ])
    const base = `/api/v1/face-recognition/${e.projectId}/guests`
    return {
      guests: rows.map((r) => r.dto),
      scanned: progress.scanned,
      pending: progress.pending.map((p) => ({ ...original(p), url: fileUrls.studio(p.fileId) })),
      selfies: guests.filter((g) => g.face?.selfieKey !== g.selfieKey).map((g) => ({ guestId: g.id, url: `${base}/${g.id}/selfie`, url2: g.selfie2Key ? `${base}/${g.id}/selfie2` : null })),
    }
  }

  /** Changes are made one request at a time per event (two open tabs can't trip over each other). */
  private change<T>(faceEventId: string, fn: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${faceEventId}))`
        return fn(tx)
      },
      { maxWait: 20_000, timeout: 60_000 },
    )
  }

  /** A guest not yet reviewed or sent is "Matched" once they have a sure photo. */
  private async settle(tx: Tx, guestId: string, afterStudioChange = false) {
    const guest = await tx.faceGuest.findUnique({ where: { id: guestId }, select: { status: true } })
    // A change by the studio after a review needs a new review; a sent guest stays Sent.
    if (!guest || guest.status === 'SENT' || (guest.status === 'REVIEWED' && !afterStudioChange)) return
    const n = await tx.faceMatch.count({ where: { faceGuestId: guestId, removed: false, doubtful: false } })
    await tx.faceGuest.update({ where: { id: guestId }, data: { status: n ? 'MATCHED' : 'WAITING', searchedAt: new Date() } })
  }

  /** One photo's faces, compared with the registered guests. Nothing is kept for faces that are none of them. */
  async addPhoto(studioId: string, projectId: string, b: FacePeopleScan) {
    const e = await this.event(studioId, projectId)
    if (!(await this.prisma.photo.findFirst({ where: { ...this.faces.scanWhere(e), id: b.photoId }, select: { id: true } }))) throw notFound('Photo')
    const found = b.faces.map((f) => ({ box: [...f.box, b.aspect], low: f.low, descriptor: fromBase64(f.descriptor) }))
    if (found.some((f) => f.descriptor.some((n) => !Number.isFinite(n)))) throw badRequest('Invalid face data')
    await this.change(e.id, async (tx) => {
      const guests = await this.samples(tx, e.id)
      // Nobody to look for yet: not recorded, so it is read once someone registers.
      if (!guests.length) return
      const key = { faceEventId: e.id, photoId: b.photoId }
      const row = await tx.facePeoplePhoto.findUnique({ where: { faceEventId_photoId: key } })
      const seen = new Set(row?.seen ?? [])
      const fresh = new Set(guests.filter((g) => !seen.has(g.key)).map((g) => g.id))
      if (!fresh.size) return
      // Everyone is allocated, so a newcomer can't take an earlier guest's face; only newcomers are added.
      const all = allocateFaces(found, guests)
      const add = all.filter((a) => fresh.has(a.guest))
      if (add.length) {
        await tx.faceMatch.createMany({ data: add.map((a) => ({ faceGuestId: a.guest, photoId: b.photoId, source: 'ai', doubtful: a.doubtful, box: found[a.face].box })), skipDuplicates: true })
      }
      // A face that is clearly a newcomer's is no longer a "maybe" for an earlier guest.
      const claimed = add.filter((a) => !a.doubtful).map((a) => found[a.face].box)
      if (claimed.length) {
        const maybes = await tx.faceMatch.findMany({ where: { photoId: b.photoId, source: 'ai', doubtful: true, removed: false, faceGuestId: { in: guests.filter((g) => !fresh.has(g.id)).map((g) => g.id) } }, select: { id: true, box: true } })
        const drop = maybes.filter((m) => claimed.some((c) => sameFace(c, m.box))).map((m) => m.id)
        if (drop.length) await tx.faceMatch.deleteMany({ where: { id: { in: drop } } })
      }
      const data = { faceCount: all.length, seen: [...new Set([...seen, ...guests.map((g) => g.key)])], scannedAt: new Date() }
      await tx.facePeoplePhoto.upsert({ where: { faceEventId_photoId: key }, create: { ...key, ...data }, update: data })
      for (const a of add) await this.settle(tx, a.guest)
    })
    return { ok: true }
  }

  /** A guest's registration photos as read in the browser. */
  async selfie(studioId: string, projectId: string, b: FacePeopleSelfie) {
    const e = await this.event(studioId, projectId)
    const g = await this.prisma.faceGuest.findFirst({ where: { id: b.guestId, faceEventId: e.id }, select: { id: true, selfieKey: true } })
    if (!g) throw notFound('Guest')
    const bytes = (s: string | null | undefined) => (s ? toBytes(fromBase64(s)) : null)
    const data = { selfieKey: g.selfieKey, descriptor: bytes(b.descriptor), descriptor2: bytes(b.descriptor2), checkedAt: new Date() }
    await this.prisma.faceGuestFace.upsert({ where: { faceGuestId: g.id }, create: { faceGuestId: g.id, ...data }, update: data })
    return { ok: true }
  }

  /** Folders of an upload being searched as it goes: added to the event's folders. */
  async addFolders(studioId: string, projectId: string, b: FacePeopleFolders) {
    const e = await this.event(studioId, projectId)
    const own = await this.prisma.selectionFolder.count({ where: { selectionId: e.projectId, id: { in: b.folderIds } } })
    if (own !== new Set(b.folderIds).size) throw badRequest('Choose folders of this event')
    await this.prisma.faceEvent.update({ where: { id: e.id }, data: { scanFolderIds: [...new Set([...(e.scanFolderIds as string[]), ...b.folderIds])] } })
    return { ok: true }
  }

  async detail(studioId: string, projectId: string, guestId: string): Promise<FaceGuestPhotosDto> {
    const e = await this.event(studioId, projectId)
    const row = await this.guestRow(e, guestId)
    return { guest: row.dto, photos: row.mine.map((m) => ({ photoId: m.photoId, thumbUrl: thumbOf(row.photo(m.photoId)), doubtful: m.doubtful })) }
  }

  /** "Yes, this is them": doubtful photos become theirs. */
  async confirm(studioId: string, projectId: string, guestId: string, b: FaceConfirm) {
    const e = await this.event(studioId, projectId)
    await this.guestRow(e, guestId)
    await this.change(e.id, async (tx) => {
      const done = await tx.faceMatch.updateMany({ where: { faceGuestId: guestId, photoId: { in: b.photoIds }, removed: false, doubtful: true }, data: { doubtful: false } })
      if (done.count) await this.settle(tx, guestId, true)
    })
    return this.detail(studioId, projectId, guestId)
  }

  /** "Not this person": the photo is taken from the guest and stays off when photos are read again. */
  async removePhoto(studioId: string, projectId: string, guestId: string, photoId: string) {
    const e = await this.event(studioId, projectId)
    await this.guestRow(e, guestId)
    await this.change(e.id, async (tx) => {
      const done = await tx.faceMatch.updateMany({ where: { faceGuestId: guestId, photoId, removed: false }, data: { removed: true, doubtful: false } })
      if (!done.count) throw notFound('Photo')
      await this.settle(tx, guestId, true)
    })
    return this.detail(studioId, projectId, guestId)
  }

  /** Each guest's sure photos, to copy their originals from the studio's computer. */
  async originals(studioId: string, projectId: string): Promise<FaceGuestOriginalsDto> {
    const e = await this.event(studioId, projectId)
    const rows = await this.guestRows(e)
    return {
      event: e.project.event.title,
      guests: rows.filter((r) => r.sure.length).map((r) => ({ guestId: r.dto.guestId, number: r.dto.number, name: r.dto.name, phone: r.dto.phone, photos: r.sure.map((m) => original(r.photo(m.photoId))) })),
    }
  }

  /** One guest's sure photos (the stored copies) as a ZIP, named after the studio's own file names. */
  async zip(studioId: string, projectId: string, guestId: string, res: Response) {
    const e = await this.event(studioId, projectId)
    const row = await this.guestRow(e, guestId)
    const photos = await this.prisma.photo.findMany({
      where: { selectionId: e.projectId, deletedAt: null, id: { in: row.sure.map((m) => m.photoId) } },
      include: { file: true },
      orderBy: { position: 'asc' },
    })
    const safe = row.dto.name.replace(/[^\p{L}\p{M}\p{N}-]+/gu, '-').replace(/-+/g, '-') || 'photos'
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
    this.log.log(`event ${e.id}: ${n} photos downloaded for guest ${guestId}`)
    await zip.finalize()
  }
}
