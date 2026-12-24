import { Injectable, Logger } from '@nestjs/common'
import type { FaceEvent, FaceMatch, Prisma } from '@prisma/client'
import {
  allocateByLook,
  allocateFaces,
  FACE_MORE_AGAIN_MAX,
  FACE_MORE_MAX,
  FACE_AURA_CHECK,
  FACE_AURA_SURE,
  FACE_SURE_DISTANCE,
  FACE_CHECK_DISTANCE,
  faceDistance,
  LOOK_BYTES,
  LOOK_FACE_MAX,
  ORIGINAL_TYPES,
  pickMoreFaces,
  type FaceAccurate,
  type FaceAccurateResult,
  type FaceConfirm,
  type FaceReject,
  type FaceCoverDto,
  type FaceGuestOriginalsDto,
  type FaceGuestPhotosDto,
  type FaceGuestStatus,
  type FaceOriginal,
  type FaceOriginalDto,
  type FaceOriginalSignDto,
  type FacePeopleDto,
  type FacePeopleFolders,
  type FacePeopleGuestDto,
  type FacePeopleScan,
  type FacePeopleScanResult,
  type FacePeopleSelfie,
  type FaceSecondCheck,
} from '@weddyzone/shared'
import archiver from 'archiver'
import type { Response } from 'express'
import { extname } from 'node:path'
import { badRequest, notFound } from '../common/errors'
import { fileUrls } from '../core/files.service'
import { UsageService } from '../core/usage.service'
import { originalKey, sentOriginal, StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { readAll } from '../selections/previews.service'
import { assertFaceEventAllowed } from './face-access'
import { FaceService } from './face.service'

// Face Recognition's People page. The studio's browser finds the faces in each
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

/** The Accurate engine learns from at most this many of the faces the studio confirmed for each guest. */
const TAUGHT_PER_GUEST = 24
/** ...and from at most this many of the faces the studio said "Not this person" to (FACE_AURA_NOT_MAX in the shared code). */
const REJECTED_PER_GUEST = 24
/** At most `n` of the list, spread evenly from the first to the last. */
const spreadOut = <T>(list: T[], n: number): T[] => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]))

/** The faces the studio said "Not this person" to, a few for each guest, spread across their removed photos. */
function rejectedFaces(removed: { faceGuestId: string; photoId: string; box: number[] }[]) {
  const byGuest = new Map<string, { guestId: string; photoId: string; box: number[] }[]>()
  for (const m of removed) if (m.box.length === 5) byGuest.set(m.faceGuestId, [...(byGuest.get(m.faceGuestId) ?? []), { guestId: m.faceGuestId, photoId: m.photoId, box: m.box }])
  return [...byGuest.values()].flatMap((list) => spreadOut(list, REJECTED_PER_GUEST))
}

const thumbOf = (p: Photo) => fileUrls.studio(p.thumbFileId ?? p.fileId)
const original = (p: Photo): FaceOriginalDto => ({ photoId: p.id, originalName: p.originalName, folder: p.folder, size: p.originalSize, relativePath: p.relativePath, sha256: p.sha256 })

@Injectable()
export class FacePeopleService {
  private readonly log = new Logger('FacePeople')

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly faces: FaceService,
    private readonly usage: UsageService,
  ) {}

  /** The studio's own event; 404 when Face Recognition is off (checked in assertFaceEventAllowed). */
  private async event(studioId: string, projectId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.prisma.faceEvent.findFirst({ where: { projectId, studioId, purgedAt: null, project: { deletedAt: null } }, include: { project: { include: { event: true } } } })
    if (!e) throw notFound('Face Recognition event')
    return e
  }

  /**
   * The guests who can be looked for: those with a face read from the photo they registered with. With
   * `more`, also some of their faces already found in this event's photos (sure ones, or ones the studio
   * confirmed): what they look like here is a better guide than their registration photo alone. When
   * looking again, up to FACE_MORE_AGAIN_MAX of them, spread across all of the guest's found photos.
   */
  private async samples(db: Tx, faceEventId: string, more = false, again = false) {
    const rows = await db.faceGuest.findMany({ where: { faceEventId }, select: { id: true, selfieKey: true, face: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    // A plain SQL read (the faces come back as bytes directly): the same rows, in the same order, about
    // twice as fast as the same query through the ORM, which this runs for every photo of a search.
    const found = more
      ? (
          await db.$queryRaw<{ face_guest_id: string; descriptor: Buffer; distance: number | null; confirmed: boolean }[]>`
            SELECT m.face_guest_id, m.descriptor, m.distance, m.confirmed
            FROM face_matches m
            JOIN face_guests g ON g.id = m.face_guest_id
            WHERE g.face_event_id = ${faceEventId}::uuid
              AND m.removed = false AND m.doubtful = false AND m.descriptor IS NOT NULL
              AND (m.basis IN ('face', 'checked') OR (m.basis = 'veto' AND m.confirmed = true))
              AND (m.confirmed = true OR m.distance <= ${FACE_SURE_DISTANCE})
            ORDER BY m.distance ASC
            LIMIT 4000`
        ).map((m) => ({ faceGuestId: m.face_guest_id, descriptor: m.descriptor, distance: m.distance, confirmed: m.confirmed }))
      : []
    return rows.flatMap((g) => {
      if (!g.face || g.face.selfieKey !== g.selfieKey) return []
      const descriptors = [g.face.descriptor, g.face.descriptor2].flatMap((d) => (d ? [toNumbers(d)] : []))
      if (!descriptors.length) return []
      const mine = pickMoreFaces(found.filter((m) => m.faceGuestId === g.id), again ? FACE_MORE_AGAIN_MAX : FACE_MORE_MAX).map((m) => toNumbers(m.descriptor!))
      return [{ id: g.id, key: g.selfieKey, descriptors, more: mine }]
    })
  }

  /** The chosen folders' photos, split into those searched for every guest and those still to search. */
  private async progress(e: Pick<FaceEvent, 'id' | 'projectId' | 'scanFolderIds'>, all = false, accurate = false) {
    const [photos, read, guests] = await Promise.all([
      this.prisma.photo.findMany({ where: this.faces.scanWhere(e), select: photoSelect, orderBy: { position: 'asc' } }),
      this.prisma.facePeoplePhoto.findMany({ where: { faceEventId: e.id }, select: { photoId: true, seen: true } }),
      // The Accurate engine reads the registration photos itself: every registered guest counts, not only those the standard engine could read.
      accurate ? this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { selfieKey: true } }).then((g) => g.map((x) => ({ key: x.selfieKey }))) : this.samples(this.prisma, e.id),
    ])
    const seen = new Map(read.map((r) => [r.photoId, new Set(r.seen)]))
    // "All": every photo, to be looked at again (once there is someone to look for).
    const pending = photos.filter((p) => {
      const s = seen.get(p.id)
      return all ? guests.length > 0 : !s || guests.some((g) => !s.has(g.key))
    })
    return { scanned: photos.length - pending.length, pending }
  }

  /** Every registered guest in the order they registered (their number), with their live photos. */
  private async guestRows(e: Pick<FaceEvent, 'id' | 'projectId'>) {
    const [guests, matches, photos] = await Promise.all([
      this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, include: { face: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.faceMatch.findMany({ where: { removed: false, guest: { faceEventId: e.id } }, omit: { descriptor: true } }),
      this.prisma.photo.findMany({ where: { selectionId: e.projectId, deletedAt: null }, select: photoSelect, orderBy: { position: 'asc' } }),
    ])
    const byId = new Map(photos.map((p, i) => [p.id, { p, i }]))
    const size = (box: number[]) => box[2] * box[3]
    const cover = (list: Omit<FaceMatch, 'descriptor'>[]): FaceCoverDto | null => {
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

  async list(studioId: string, projectId: string, all = false, accurate = false): Promise<FacePeopleDto> {
    const e = await this.event(studioId, projectId)
    const [rows, progress, guests, removed] = await Promise.all([
      this.guestRows(e),
      this.progress(e, all, accurate),
      this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { id: true, selfieKey: true, selfie2Key: true, face: { select: { selfieKey: true } } }, orderBy: { createdAt: 'asc' } }),
      // "Not this person": the engine's own drops delete the row, so a removed row is always the studio's word.
      accurate ? this.prisma.faceMatch.findMany({ where: { removed: true, guest: { faceEventId: e.id } }, select: { faceGuestId: true, photoId: true, box: true }, orderBy: { createdAt: 'asc' } }) : Promise.resolve([]),
    ])
    const base = `/api/v1/face-recognition/${e.projectId}/guests`
    // What the studio confirmed is certain: the Accurate engine learns from those faces (spread across each guest's photos).
    const taught = accurate
      ? rows.flatMap((r) => spreadOut(r.mine.filter((m) => m.confirmed && m.box.length === 5), TAUGHT_PER_GUEST).map((m) => ({ guestId: r.dto.guestId, photoId: m.photoId, box: m.box })))
      : undefined
    return {
      guests: rows.map((r) => r.dto),
      scanned: progress.scanned,
      pending: progress.pending.map((p) => ({ ...original(p), url: fileUrls.studio(p.fileId) })),
      // The Accurate engine reads every guest's registration photos itself, whatever the standard engine has read.
      selfies: guests.filter((g) => accurate || g.face?.selfieKey !== g.selfieKey).map((g) => ({ guestId: g.id, url: `${base}/${g.id}/selfie`, url2: g.selfie2Key ? `${base}/${g.id}/selfie2` : null, key: g.selfieKey, key2: g.selfie2Key })),
      ...(taught ? { taught } : {}),
      ...(accurate ? { rejected: rejectedFaces(removed) } : {}),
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

  /**
   * One photo's faces, compared with the registered guests. Nothing is kept for faces that are none of
   * them. The same photo can be sent again (after more of the guests' photos are known): a guest already
   * sure in it, or told "not this person", is left alone; one who was only "doubtful" can become sure;
   * a guest not found in it before is looked for again.
   */
  async addPhoto(studioId: string, projectId: string, b: FacePeopleScan): Promise<FacePeopleScanResult> {
    const e = await this.event(studioId, projectId)
    if (!(await this.prisma.photo.findFirst({ where: { ...this.faces.scanWhere(e), id: b.photoId }, select: { id: true } }))) throw notFound('Photo')
    const found = b.faces.map((f) => ({ box: [...f.box, b.aspect], low: f.low, descriptor: fromBase64(f.descriptor), look: f.look ? Buffer.from(f.look, 'base64') : null }))
    if (found.some((f) => f.descriptor.some((n) => !Number.isFinite(n)))) throw badRequest('Invalid face data')
    if (found.some((f) => f.look && f.look.length !== LOOK_BYTES)) throw badRequest('Invalid look data')
    // Look again: the second step after Find guests. It compares with more of each guest's found photos, and
    // also looks at what the guest wears where their face is not clear.
    const again = b.again === true
    const result: FacePeopleScanResult = { ok: true, taken: [], learned: 0, added: 0, ...(again ? { byLook: 0 } : {}) }
    await this.change(e.id, async (tx) => {
      // A photo with no faces has nothing to compare: the guests' found faces are not read for it.
      const guests = await this.samples(tx, e.id, found.length > 0, again)
      // Nobody to look for yet: not recorded, so it is read once someone registers.
      if (!guests.length) return
      const key = { faceEventId: e.id, photoId: b.photoId }
      const [row, rows] = await Promise.all([
        tx.facePeoplePhoto.findUnique({ where: { faceEventId_photoId: key } }),
        tx.faceMatch.findMany({ where: { photoId: b.photoId, guest: { faceEventId: e.id } } }),
      ])
      const taken = new Set<number>()
      const touched = new Set<string>()

      // A guest already sure here keeps the photo. Their face is kept (once) to compare with later.
      for (const r of rows.filter((m) => !m.removed && !m.doubtful && m.box.length === 5)) {
        const i = found.findIndex((f) => sameFace(r.box, f.box))
        if (i < 0) continue
        taken.add(i)
        const mine = guests.find((g) => g.id === r.faceGuestId)
        // What they wear is kept with their sure photos, to find them where their face is not clear.
        const lookData = !r.look && found[i].look ? { look: found[i].look } : {}
        if (r.descriptor || !mine) {
          if (lookData.look) await tx.faceMatch.update({ where: { id: r.id }, data: lookData })
          continue
        }
        const own = Math.min(...mine.descriptors.map((d) => faceDistance(found[i].descriptor, d)))
        await tx.faceMatch.update({ where: { id: r.id }, data: { descriptor: toBytes(found[i].descriptor), distance: own, ...lookData } })
        if (r.confirmed || own <= FACE_SURE_DISTANCE) result.learned++
      }

      // The rest of the faces go to the guests who are not yet sure here or turned down ("not this person").
      const settled = new Set(rows.filter((m) => m.removed || !m.doubtful).map((m) => m.faceGuestId))
      const pool = guests.filter((g) => !settled.has(g.id))
      const candidates = found.map((f, i) => ({ f, i })).filter((c) => !taken.has(c.i))
      const all = allocateFaces(candidates.map((c) => c.f), pool)
      const maybe = new Map(rows.filter((m) => !m.removed && m.doubtful).map((m) => [m.faceGuestId, m]))
      // A face that is clearly one guest's is no longer a "maybe" for another who got nothing else here.
      const claims = all.filter((a) => !a.doubtful).map((a) => ({ guest: a.guest, box: found[candidates[a.face].i].box }))
      const drop = [...maybe.values()].filter((m) => !all.some((a) => a.guest === m.faceGuestId) && claims.some((c) => c.guest !== m.faceGuestId && sameFace(c.box, m.box))).map((m) => m.id)
      if (drop.length) await tx.faceMatch.deleteMany({ where: { id: { in: drop } } })
      for (const a of all) {
        const i = candidates[a.face].i
        // Matched by the face (a photo first found by what the guest wears is now confirmed by the face).
        const data = { box: found[i].box, descriptor: toBytes(found[i].descriptor), distance: a.own, basis: 'face', ...(found[i].look ? { look: found[i].look } : {}) }
        const old = maybe.get(a.guest)
        // The second model did not agree with this very face: it waits for the studio, however often it is read.
        if (old?.basis === 'veto' && sameFace(old.box, found[i].box)) continue
        if (!old) {
          await tx.faceMatch.create({ data: { faceGuestId: a.guest, photoId: b.photoId, source: 'ai', doubtful: a.doubtful, ...(again ? { again: true } : {}), ...data } })
          touched.add(a.guest)
        } else if (old.doubtful && !a.doubtful) {
          await tx.faceMatch.update({ where: { id: old.id }, data: { ...data, doubtful: false, ...(again ? { again: true } : {}) } })
          touched.add(a.guest)
        } else {
          await tx.faceMatch.update({ where: { id: old.id }, data })
        }
        if (!a.doubtful) {
          taken.add(i)
          if (!old || old.doubtful) result.added++
          if (a.own <= FACE_SURE_DISTANCE) result.learned++
        }
      }

      // Look again: a face no guest could be told from by its face may still be a guest by what they wear (the
      // colours of their hair and clothes in their sure photos). Only a "possible match": it waits for the studio.
      if (again && found.some((f) => f.look)) {
        const claimed = new Set([...taken, ...all.map((a) => candidates[a.face].i)])
        const allocated = new Set(all.map((a) => a.guest))
        const open = new Set(pool.map((g) => g.id).filter((id) => !allocated.has(id) && !maybe.has(id)))
        const looks = await tx.faceMatch.findMany({
          where: { guest: { faceEventId: e.id }, removed: false, look: { not: null }, photoId: { not: b.photoId }, OR: [{ doubtful: false }, { confirmed: true }] },
          select: { faceGuestId: true, look: true },
          take: 6000,
        })
        const lookGuests = guests
          .map((g) => ({ id: g.id, looks: looks.filter((m) => m.faceGuestId === g.id).map((m) => Array.from(m.look!)), open: open.has(g.id) }))
          .filter((g) => g.looks.length)
        const lookFaces = found.map((f, i) => ({ look: f.look ? Array.from(f.look) : null, open: !claimed.has(i) }))
        for (const a of allocateByLook(lookFaces, lookGuests)) {
          const f = found[a.face]
          const own = Math.min(...guests.find((g) => g.id === a.guest)!.descriptors.map((d) => faceDistance(f.descriptor, d)))
          if (own > LOOK_FACE_MAX) continue
          await tx.faceMatch.create({
            data: { faceGuestId: a.guest, photoId: b.photoId, source: 'ai', doubtful: true, basis: 'look', again: true, box: f.box, descriptor: toBytes(f.descriptor), distance: own, look: f.look },
          })
          touched.add(a.guest)
          result.byLook = (result.byLook ?? 0) + 1
        }
      }

      const faceCount = await tx.faceMatch.count({ where: { photoId: b.photoId, removed: false, guest: { faceEventId: e.id } } })
      const data = { faceCount, seen: [...new Set([...(row?.seen ?? []), ...guests.map((g) => g.key)])], scannedAt: new Date() }
      await tx.facePeoplePhoto.upsert({ where: { faceEventId_photoId: key }, create: { ...key, ...data }, update: data })
      for (const g of touched) await this.settle(tx, g)
      result.taken = [...taken].sort((x, y) => x - y)
    })
    return result
  }

  /**
   * One photo as the Accurate engine (YuNet + AuraFace, read and compared in the studio's browser) saw it: only the faces
   * that are a guest's come here, nothing about anyone else. The same photo can be sent again (the engine learns what a
   * guest looks like at this event as it goes, and Look again judges every photo afresh): the latest word of the engine
   * replaces its own earlier one, so a guest can become sure, go back to "please check", or lose a photo the engine no
   * longer finds them in. What the studio decided is never changed: "not this person", "yes, this is them", a guest it has
   * already reviewed or sent, and photos it added itself. A face another guest surely holds already is "please check".
   * These matches carry no 128-number face, so the standard engine's learning and second check never touch them.
   */
  async addAccurate(studioId: string, projectId: string, b: FaceAccurate): Promise<FaceAccurateResult> {
    const e = await this.event(studioId, projectId)
    if (!(await this.prisma.photo.findFirst({ where: { ...this.faces.scanWhere(e), id: b.photoId }, select: { id: true } }))) throw notFound('Photo')
    const compared = [...new Set(b.guests)]
    const guests = await this.prisma.faceGuest.findMany({ where: { faceEventId: e.id, id: { in: compared } }, select: { id: true, selfieKey: true, status: true } })
    if (guests.length !== compared.length) throw badRequest('Choose guests of this event')
    const known = new Set(compared)
    if (b.matches.some((m) => !known.has(m.guestId)) || new Set(b.matches.map((m) => m.guestId)).size !== b.matches.length) throw badRequest('Invalid matches')
    const result: FaceAccurateResult = { ok: true, added: 0, maybe: 0, dropped: 0 }
    // A guest the studio has already reviewed or sent keeps what they have: the engine only adds to those.
    const open = new Set(guests.filter((g) => g.status !== 'REVIEWED' && g.status !== 'SENT').map((g) => g.id))
    // The engine's own earlier word: not removed or confirmed by the studio, not added by hand.
    const engineOwn = (r: { basis: string; confirmed: boolean; removed: boolean; source: string }) => r.basis === 'aura' && !r.confirmed && !r.removed && r.source === 'ai'
    await this.change(e.id, async (tx) => {
      const rows = await tx.faceMatch.findMany({ where: { photoId: b.photoId, guest: { faceEventId: e.id } }, select: { id: true, faceGuestId: true, removed: true, doubtful: true, box: true, basis: true, confirmed: true, source: true, similarity: true } })
      const touched = new Set<string>()
      for (const m of b.matches) {
        const old = rows.find((r) => r.faceGuestId === m.guestId)
        // "Not this person" stays off.
        if (old?.removed) continue
        const box = [...m.box, b.aspect]
        // This very face is another guest's for sure: this one waits for the studio.
        const doubtful = m.doubtful || rows.some((r) => r.faceGuestId !== m.guestId && !r.removed && !r.doubtful && sameFace(r.box, box))
        const data = { box, similarity: m.similarity, basis: 'aura' }
        if (!old) {
          const made = await tx.faceMatch.create({ data: { faceGuestId: m.guestId, photoId: b.photoId, source: 'ai', doubtful, ...data }, select: { id: true } })
          rows.push({ id: made.id, faceGuestId: m.guestId, removed: false, doubtful, box, basis: 'aura', confirmed: false, source: 'ai', similarity: m.similarity })
          touched.add(m.guestId)
          result[doubtful ? 'maybe' : 'added']++
        } else if (old.doubtful && !doubtful) {
          await tx.faceMatch.update({ where: { id: old.id }, data: { ...data, doubtful: false } })
          old.doubtful = false
          old.similarity = m.similarity
          touched.add(m.guestId)
          result.added++
        } else if (engineOwn(old) && m.similarity > (old.similarity ?? -1)) {
          // Found again and more alike than before: the better reading is kept (sure or not stays as it was).
          await tx.faceMatch.update({ where: { id: old.id }, data })
          old.similarity = m.similarity
        }
        // Otherwise (sure and still sure, still "please check", or the studio's own word): left as it is.
      }
      // What the engine matched under its older, looser limits is judged by today's: less alike than "please check" is
      // taken off, less alike than sure waits for the studio. It depends only on how alike the face was, so a run
      // that is stopped half way, or one that has not learned the guests' looks yet, loses nothing it had earned.
      for (const r of rows) {
        if (!engineOwn(r) || !open.has(r.faceGuestId) || r.similarity === null) continue
        if (r.similarity < FACE_AURA_CHECK) {
          await tx.faceMatch.delete({ where: { id: r.id } })
          r.removed = true
          touched.add(r.faceGuestId)
          result.dropped++
        } else if (!r.doubtful && r.similarity < FACE_AURA_SURE) {
          await tx.faceMatch.update({ where: { id: r.id }, data: { doubtful: true } })
          r.doubtful = true
          touched.add(r.faceGuestId)
          result.maybe++
        }
      }
      const key = { faceEventId: e.id, photoId: b.photoId }
      const [row, faceCount] = await Promise.all([
        tx.facePeoplePhoto.findUnique({ where: { faceEventId_photoId: key } }),
        tx.faceMatch.count({ where: { photoId: b.photoId, removed: false, guest: { faceEventId: e.id } } }),
      ])
      const data = { faceCount, seen: [...new Set([...(row?.seen ?? []), ...guests.map((g) => g.selfieKey)])], scannedAt: new Date() }
      await tx.facePeoplePhoto.upsert({ where: { faceEventId_photoId: key }, create: { ...key, ...data }, update: data })
      for (const g of touched) await this.settle(tx, g)
    })
    return result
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
    return {
      guest: row.dto,
      photos: row.mine.map((m) => {
        const p = row.photo(m.photoId)
        // What the studio has reviewed, confirmed or sent is its own word: the second model leaves it alone.
        const check = !m.doubtful && m.basis === 'face' && !m.confirmed && (m.distance ?? 0) > FACE_CHECK_DISTANCE && !['REVIEWED', 'SENT'].includes(row.dto.status)
        return { photoId: m.photoId, thumbUrl: thumbOf(p), url: fileUrls.studio(p.fileId), doubtful: m.doubtful, basis: m.basis === 'look' ? ('look' as const) : ('face' as const), again: m.again, box: m.box, ...(check ? { check } : {}) }
      }),
    }
  }

  /** "Yes, this is them": doubtful photos become theirs. */
  async confirm(studioId: string, projectId: string, guestId: string, b: FaceConfirm) {
    const e = await this.event(studioId, projectId)
    await this.guestRow(e, guestId)
    await this.change(e.id, async (tx) => {
      // "Yes" is the studio's word: these faces are then trusted to find the guest's other photos.
      const done = await tx.faceMatch.updateMany({ where: { faceGuestId: guestId, photoId: { in: b.photoIds }, removed: false, doubtful: true }, data: { doubtful: false, confirmed: true } })
      if (done.count) await this.settle(tx, guestId, true)
    })
    return this.detail(studioId, projectId, guestId)
  }

  /**
   * "Delete all" on the please-check screen: every listed "please check" photo is taken from the guest, exactly as
   * "Not this person" does for one (it stays off when photos are read again). Only photos still waiting to be
   * checked are touched, so a photo that has become a sure match in the meantime is left alone.
   */
  async rejectPhotos(studioId: string, projectId: string, guestId: string, b: FaceReject) {
    const e = await this.event(studioId, projectId)
    await this.guestRow(e, guestId)
    await this.change(e.id, async (tx) => {
      const done = await tx.faceMatch.updateMany({ where: { faceGuestId: guestId, photoId: { in: b.photoIds }, removed: false, doubtful: true }, data: { removed: true, doubtful: false } })
      if (done.count) await this.settle(tx, guestId, true)
    })
    return this.detail(studioId, projectId, guestId)
  }

  /**
   * The browser's second, stronger model has looked. "Please check" photos it agrees with become the guest's;
   * sure ones it does not agree with wait for the studio. Not marked as confirmed (that is the studio's own
   * word), only matches made by the face count, and nothing is removed.
   */
  async secondCheck(studioId: string, projectId: string, guestId: string, b: FaceSecondCheck) {
    const e = await this.event(studioId, projectId)
    const { status } = (await this.guestRow(e, guestId)).dto
    return this.change(e.id, async (tx) => {
      const of = (photoIds: string[]) => ({ faceGuestId: guestId, photoId: { in: photoIds }, removed: false, basis: 'face' })
      const done = await tx.faceMatch.updateMany({ where: { ...of(b.photoIds), doubtful: true }, data: { doubtful: false, basis: 'checked' } })
      // The sure ones it agrees with are not looked at again.
      await tx.faceMatch.updateMany({ where: { ...of(b.photoIds), doubtful: false }, data: { basis: 'checked' } })
      const held =
        b.doubtIds?.length && !['REVIEWED', 'SENT'].includes(status)
          ? await tx.faceMatch.updateMany({ where: { ...of(b.doubtIds), doubtful: false, confirmed: false }, data: { doubtful: true, basis: 'veto' } })
          : { count: 0 }
      if (done.count || held.count) await this.settle(tx, guestId)
      return { ok: true, added: done.count, ...(held.count ? { held: held.count } : {}) }
    })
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

  /** Each guest's sure photos, to copy their originals from the studio's computer, or to send them. */
  async originals(studioId: string, projectId: string): Promise<FaceGuestOriginalsDto> {
    const e = await this.event(studioId, projectId)
    const rows = (await this.guestRows(e)).filter((r) => r.sure.length)
    const ids = [...new Set(rows.flatMap((r) => r.sure.map((m) => m.photoId)))]
    const kept = await this.prisma.photo.findMany({ where: { id: { in: ids } }, select: { id: true, originalFile: { select: { storageKey: true, deletedAt: true } } } })
    const uploaded = new Set(kept.filter((p) => sentOriginal(p.originalFile)).map((p) => p.id))
    return {
      event: e.project.event.title,
      guests: rows.map((r) => ({
        guestId: r.dto.guestId,
        number: r.dto.number,
        name: r.dto.name,
        phone: r.dto.phone,
        status: r.dto.status,
        doubtful: r.dto.doubtful,
        photos: r.sure.map((m) => {
          const p = r.photo(m.photoId)
          return { ...original(p), thumbUrl: thumbOf(p), uploaded: uploaded.has(p.id) }
        }),
      })),
    }
  }

  /** A guest's sure photo of this event. No other photo's original may be uploaded. */
  private async sendable(e: { id: string; projectId: string }, photoId: string) {
    const photo = await this.prisma.photo.findFirst({
      where: { id: photoId, selectionId: e.projectId, deletedAt: null },
      select: { id: true, eventId: true, originalName: true, sha256: true, originalFile: { select: { storageKey: true, deletedAt: true } } },
    })
    if (!photo) throw notFound('Photo')
    const match = await this.prisma.faceMatch.findFirst({ where: { photoId, removed: false, doubtful: false, guest: { faceEventId: e.id } }, select: { id: true } })
    if (!match) throw notFound('Photo')
    return { ...photo, uploaded: Boolean(sentOriginal(photo.originalFile)) }
  }

  /** Where the browser PUTs one matched photo's original, unless it is already uploaded. */
  async signOriginal(studioId: string, projectId: string, b: FaceOriginal): Promise<FaceOriginalSignDto> {
    const e = await this.event(studioId, projectId)
    const p = await this.sendable(e, b.photoId)
    if (p.uploaded) return { uploaded: true }
    // The fingerprint taken when the photo was uploaded: any other file is not its original.
    if (p.sha256 && p.sha256 !== b.sha256) throw badRequest('That file is not the original of this photo')
    await this.usage.assertStorage(studioId, b.size)
    const { url, headers } = await this.storage.signPutOriginal(originalKey(p.eventId, p.id, b.ext), ORIGINAL_TYPES[b.ext], b.size)
    return { uploaded: false, put: { url, headers } }
  }

  /** The original is in storage: kept beside its photo, and counted in the studio's storage. */
  async originalDone(studioId: string, projectId: string, b: FaceOriginal) {
    const e = await this.event(studioId, projectId)
    const p = await this.sendable(e, b.photoId)
    if (p.uploaded) return { ok: true }
    const key = originalKey(p.eventId, p.id, b.ext)
    if ((await this.storage.size(key)) !== b.size) throw badRequest('The upload did not finish. Try again.')
    const name = `${(p.originalName ?? 'photo').replace(/\.[^.]*$/, '').slice(0, 180)}.${b.ext}`
    const data = { studioId, kind: 'PHOTO' as const, originalName: name, mimeType: ORIGINAL_TYPES[b.ext], size: b.size, checksum: b.sha256, deletedAt: null }
    const file = await this.prisma.storedFile.upsert({ where: { storageKey: key }, create: { storageKey: key, ...data }, update: data })
    await this.prisma.photo.update({ where: { id: p.id }, data: { originalFileId: file.id } })
    return { ok: true }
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
