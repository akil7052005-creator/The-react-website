import { Injectable, Logger } from '@nestjs/common'
import type { FaceEvent, FaceGuest, Prisma } from '@prisma/client'
import {
  FACE_DEFAULT_MESSAGE,
  FACE_DEFAULT_RETENTION,
  FACE_DEFAULT_THRESHOLD,
  FACE_NOT_FOUND_MESSAGE,
  faceEventStatus,
  faceGuestDeleteOn,
  faceWindowState,
  istDateTime,
  renderFaceMessage,
  toIstParts,
  type FaceAdminRowDto,
  type FaceEventDto,
  type FaceEventRowDto,
  type FaceGuestDto,
  type FaceGuestStatus,
  type FaceMatchDto,
  type FaceReviewDto,
  type FaceSendResultDto,
  type FaceSetup,
  type FaceSide,
  type FaceSummaryDto,
} from '@weddyzone/shared'
import sharp from 'sharp'
import { badRequest, conflict, fileInvalid, notFound } from '../common/errors'
import { toIso } from '../common/util'
import { config } from '../config'
import { fileUrls } from '../core/files.service'
import { LedgerService } from '../core/ledger.service'
import { waLink } from '../core/messaging.service'
import { ORIGINAL_PREFIX, StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { readAll } from '../selections/previews.service'
import { SelectionsService } from '../selections/selections.service'
import { assertFaceAllowed, assertFaceEventAllowed, assertFaceOn, faceCaps, faceUnavailable, faceUnavailableError, newToken } from './face-access'

// Face Recognition, the studio's side: events, setup, guests, review and send. Faces are found in the
// studio's browser (FacePeopleService); clean-up and retention run in FaceJobsService. Everything is scoped to the logged-in studio (another studio's data is 404),
// and every call checks the flag and the VIP plan on the server.

const MESSAGE_CREDIT_COST = 1

@Injectable()
export class FaceService {
  private readonly log = new Logger('FaceRecognition')

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly selections: SelectionsService,
    private readonly ledger: LedgerService,
  ) {}

  url(code: string) {
    return `${config().APP_URL}/f/${code}`
  }
  galleryUrl(token: string) {
    return `${config().APP_URL}/p/${token}`
  }

  // ---------------------------------------------------------------- events

  private async event(studioId: string, projectId: string) {
    const e = await this.prisma.faceEvent.findFirst({
      where: { projectId, studioId, purgedAt: null, project: { deletedAt: null } },
      include: { project: { include: { event: { include: { client: true } } } } },
    })
    if (!e) throw notFound('Face Recognition event')
    return e
  }

  /** Photos of the project's chosen folders that are images and still there. */
  scanWhere(e: Pick<FaceEvent, 'projectId' | 'scanFolderIds'>): Prisma.PhotoWhereInput {
    return { selectionId: e.projectId, deletedAt: null, folderId: { in: (e.scanFolderIds as string[]) ?? [] }, file: { mimeType: { startsWith: 'image/' } } }
  }

  private async counts(faceEventId: string) {
    const [guests, read, matched, delivered, toReview] = await Promise.all([
      this.prisma.faceGuest.count({ where: { faceEventId } }),
      this.prisma.facePeoplePhoto.aggregate({ where: { faceEventId }, _count: true, _sum: { faceCount: true } }),
      this.prisma.faceGuest.count({ where: { faceEventId, status: { in: ['MATCHED', 'REVIEWED', 'SENT'] } } }),
      this.prisma.faceGuest.count({ where: { faceEventId, status: 'SENT' } }),
      this.prisma.faceGuest.count({ where: { faceEventId, status: 'MATCHED' } }),
    ])
    return { guests, scanned: read._count, faces: read._sum.faceCount ?? 0, matched, delivered, toReview }
  }

  /**
   * Which of the studio's events it may open: all of them on VIP, otherwise only the ones it keeps
   * from before VIP only (FaceEvent.keptAccess). `why` is set when it may open none.
   */
  private async openable(studioId: string) {
    const why = await faceUnavailable(this.prisma, studioId)
    const all: Prisma.FaceEventWhereInput = { studioId, purgedAt: null }
    if (why !== 'NOT_VIP') return { where: all, why, canEnable: why === null }
    const kept: Prisma.FaceEventWhereInput = { ...all, keptAccess: true }
    const any = await this.prisma.faceEvent.count({ where: { ...kept, project: { deletedAt: null } } })
    return { where: kept, why: any ? null : why, canEnable: false }
  }

  async summary(studioId: string): Promise<FaceSummaryDto> {
    assertFaceOn()
    const { where, why, canEnable } = await this.openable(studioId)
    const [events, guests, scanned, delivered] = await Promise.all([
      this.prisma.faceEvent.count({ where }),
      this.prisma.faceGuest.count({ where: { event: where } }),
      this.prisma.facePeoplePhoto.count({ where: { event: where } }),
      this.prisma.faceMatch.count({ where: { removed: false, doubtful: false, guest: { status: 'SENT', event: where } } }),
    ])
    return { events, guests, scanned, delivered, available: why === null, canEnable, unavailableReason: why }
  }

  async list(studioId: string, q: { page: number; limit: number; search?: string }) {
    assertFaceOn()
    const mine = await this.openable(studioId)
    if (mine.why) throw faceUnavailableError(mine.why)
    const text = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined
    const where: Prisma.FaceEventWhereInput = {
      ...mine.where,
      project: { deletedAt: null, ...(text ? { event: { OR: [{ title: text }, { client: { name: text } }] } } : {}) },
    }
    const [rows, total] = await Promise.all([
      this.prisma.faceEvent.findMany({ where, include: { project: { include: { event: { include: { client: true } } } } }, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
      this.prisma.faceEvent.count({ where }),
    ])
    const data: FaceEventRowDto[] = await Promise.all(
      rows.map(async (e) => {
        const c = await this.counts(e.id)
        return {
          projectId: e.projectId,
          eventName: e.project.event.title,
          customerName: e.project.event.client.name,
          eventDate: toIso(e.project.event.date),
          scanned: c.scanned,
          guests: c.guests,
          matched: c.matched,
          delivered: c.delivered,
          status: faceEventStatus({ enabled: e.enabled, closed: faceWindowState(e) === 'closed', guests: c.guests, scanned: c.scanned, toReview: c.toReview, sent: c.delivered }),
        }
      }),
    )
    return { data, meta: { page: q.page, limit: q.limit, total } }
  }

  /** Projects that can still be enabled (no setup yet). */
  async candidates(studioId: string) {
    await assertFaceAllowed(this.prisma, studioId)
    const rows = await this.prisma.selection.findMany({
      where: { studioId, deletedAt: null, faceEvent: null },
      include: { event: { include: { client: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    })
    return rows.map((s) => ({ projectId: s.id, eventName: s.event.title, customerName: s.event.client.name, eventDate: toIso(s.event.date) }))
  }

  async enable(studioId: string, projectId: string) {
    await assertFaceAllowed(this.prisma, studioId)
    const s = await this.selections.find(studioId, projectId)
    if (await this.prisma.faceEvent.findUnique({ where: { projectId: s.id } })) throw conflict('Face Recognition is already set up for this event')
    const folders = await this.prisma.selectionFolder.findMany({ where: { selectionId: s.id, type: 'photo' }, select: { id: true } })
    await this.prisma.faceEvent.create({
      data: {
        studioId,
        projectId: s.id,
        code: newToken(),
        // Not used for anything any more (the column is required and unique, and stays as it is).
        collectionId: `wedmanage-${s.id}`,
        messageTemplate: FACE_DEFAULT_MESSAGE,
        threshold: FACE_DEFAULT_THRESHOLD,
        retentionDays: FACE_DEFAULT_RETENTION,
        scanFolderIds: folders.map((f) => f.id),
        // On for a new event: a guest's photos appear on their own link as they are found, during or after the event, without
        // the studio sending anything. The switch on the Live tab turns it off for the event.
        liveGallery: true,
      },
    })
    this.log.log(`enabled for project ${s.id}`)
    return this.get(studioId, s.id)
  }

  async get(studioId: string, projectId: string): Promise<FaceEventDto> {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    const [c, folders, studioName] = await Promise.all([
      this.counts(e.id),
      this.prisma.selectionFolder.findMany({ where: { selectionId: e.projectId, type: 'photo' }, orderBy: [{ position: 'asc' }, { name: 'asc' }], include: { _count: { select: { photos: { where: { deletedAt: null } } } } } }),
      this.selections.studioName(studioId),
    ])
    const parts = (d: Date | null) => (d ? toIstParts(d) : null)
    // A folder deleted after the setup was made leaves its id in the saved list. The page sends the whole setup back on
    // every save (the Live gallery switch, Find guests), and saveSetup refuses ids that are not this event's folders,
    // so a stale id would make every save fail with "Choose folders of this event". Only folders that still exist go out.
    const existing = new Set(folders.map((f) => f.id))
    const setup: FaceSetup = {
      enabled: e.enabled,
      openFromDate: parts(e.openFrom)?.date,
      openFromTime: parts(e.openFrom)?.time,
      openTillDate: parts(e.openTill)?.date,
      openTillTime: parts(e.openTill)?.time,
      welcomeMessage: e.welcomeMessage,
      scanFolderIds: (e.scanFolderIds as string[]).filter((id) => existing.has(id)),
      autoScan: e.autoScan,
      liveGallery: e.liveGallery,
      threshold: e.threshold,
      watermark: e.watermark,
      retentionDays: e.retentionDays,
      messageTemplate: e.messageTemplate,
    }
    return {
      projectId: e.projectId,
      eventName: e.project.event.title,
      customerName: e.project.event.client.name,
      eventDate: toIso(e.project.event.date),
      studioName,
      code: e.code,
      url: this.url(e.code),
      windowState: faceWindowState(e),
      setup,
      coverUrl: e.coverKey ? `/api/v1/face-recognition/${e.projectId}/cover?v=${e.updatedAt.getTime()}` : null,
      folders: folders.map((f) => ({ id: f.id, name: f.name, photos: f._count.photos })),
      stats: { guests: c.guests, scanned: c.scanned, faces: c.faces, matched: c.matched, delivered: c.delivered },
      available: true,
      // False on a kept event: deleting the setup can't be undone without VIP.
      canSetUpAgain: (await faceUnavailable(this.prisma, studioId)) === null,
    }
  }

  async saveSetup(studioId: string, projectId: string, b: FaceSetup) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    const own = await this.prisma.selectionFolder.count({ where: { selectionId: e.projectId, id: { in: b.scanFolderIds } } })
    if (own !== new Set(b.scanFolderIds).size) throw badRequest('Choose folders of this event', { scanFolderIds: 'Choose folders of this event' })
    await this.prisma.faceEvent.update({
      where: { id: e.id },
      data: {
        enabled: b.enabled,
        openFrom: b.openFromDate && b.openFromTime ? istDateTime(b.openFromDate, b.openFromTime) : null,
        openTill: b.openTillDate && b.openTillTime ? istDateTime(b.openTillDate, b.openTillTime) : null,
        welcomeMessage: b.welcomeMessage,
        scanFolderIds: [...new Set(b.scanFolderIds)],
        autoScan: b.autoScan,
        // A save from a page that does not know about the live gallery leaves it as it is.
        ...(b.liveGallery === undefined ? {} : { liveGallery: b.liveGallery }),
        threshold: b.threshold,
        watermark: b.watermark,
        retentionDays: b.retentionDays,
        messageTemplate: b.messageTemplate,
      },
    })
    return this.get(studioId, projectId)
  }

  async regenerate(studioId: string, projectId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    await this.prisma.faceEvent.update({ where: { id: e.id }, data: { code: newToken() } })
    this.log.log(`link regenerated for project ${projectId}`)
    return this.get(studioId, projectId)
  }

  /** The couple's cover photo: checked as an image, resized to 1600 px JPEG (no EXIF / GPS). */
  async setCover(studioId: string, projectId: string, file: Express.Multer.File | undefined) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    if (!file) throw fileInvalid('Choose a photo')
    let jpeg: Buffer
    try {
      jpeg = await sharp(file.buffer).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
    } catch {
      throw fileInvalid('That file isn’t a photo we can use')
    }
    const key = await this.storage.save(jpeg, 'jpg', 'image/jpeg')
    await this.prisma.faceEvent.update({ where: { id: e.id }, data: { coverKey: key, coverMime: 'image/jpeg' } })
    if (e.coverKey) await this.storage.remove(e.coverKey).catch(() => undefined)
    return this.get(studioId, projectId)
  }

  async coverBytes(studioId: string, projectId: string) {
    assertFaceOn()
    const e = await this.event(studioId, projectId)
    return this.readKey(e.coverKey)
  }

  async readKey(key: string | null) {
    if (!key) throw notFound('Photo')
    const stream = await this.storage.open(key)
    if (!stream) throw notFound('Photo')
    return readAll(stream)
  }

  /** Deletes the setup: every guest's selfie and data, the face records and the cover. Wedding photos stay. */
  async remove(studioId: string, projectId: string) {
    assertFaceOn()
    const e = await this.event(studioId, projectId)
    await this.purge(e)
    await this.prisma.faceEvent.delete({ where: { id: e.id } })
    this.log.log(`setup deleted for project ${projectId}`)
  }

  /** Deletes the selfies, guests, face records, cover and sent originals of an event (retention end or delete). */
  async purge(e: Pick<FaceEvent, 'id' | 'coverKey' | 'projectId'>) {
    const guests = await this.prisma.faceGuest.findMany({ where: { faceEventId: e.id }, select: { selfieKey: true, selfie2Key: true } })
    for (const g of guests) for (const key of [g.selfieKey, g.selfie2Key]) if (key) await this.storage.remove(key).catch(() => undefined)
    if (e.coverKey) await this.storage.remove(e.coverKey).catch(() => undefined)
    // The originals uploaded for these guests' links (also of a deleted project); the wedding photos themselves stay.
    const originals = await this.prisma.storedFile.findMany({
      where: { storageKey: { startsWith: ORIGINAL_PREFIX }, photoOriginal: { is: { selectionId: e.projectId } } },
      select: { id: true, storageKey: true },
    })
    for (const f of originals) await this.storage.remove(f.storageKey).catch(() => undefined)
    const originalIds = originals.map((f) => f.id)
    await this.prisma.$transaction([
      this.prisma.photo.updateMany({ where: { originalFileId: { in: originalIds } }, data: { originalFileId: null } }),
      this.prisma.storedFile.updateMany({ where: { id: { in: originalIds }, deletedAt: null }, data: { deletedAt: new Date() } }),
      this.prisma.faceGuest.deleteMany({ where: { faceEventId: e.id } }),
      this.prisma.facePhoto.deleteMany({ where: { faceEventId: e.id } }),
      this.prisma.faceScanJob.deleteMany({ where: { faceEventId: e.id } }),
      this.prisma.facePerson.deleteMany({ where: { faceEventId: e.id } }),
      this.prisma.facePeoplePhoto.deleteMany({ where: { faceEventId: e.id } }),
    ])
  }

  // ---------------------------------------------------------------- guests

  guestDto(g: FaceGuest & { _count?: { matches: number } }, projectId: string, retention: { eventDate: Date; retentionDays: number }): FaceGuestDto {
    return {
      id: g.id,
      name: g.name,
      phone: g.phone,
      side: (g.side as FaceSide | null) ?? null,
      status: g.status as FaceGuestStatus,
      photosFound: g._count?.matches ?? 0,
      selfieUrl: `/api/v1/face-recognition/${projectId}/guests/${g.id}/selfie`,
      registeredAt: g.createdAt.toISOString(),
      sentAt: g.sentAt?.toISOString() ?? null,
      // Each guest has their own day: the retention days after their photos were sent.
      deleteOn: faceGuestDeleteOn(g.sentAt, retention.eventDate, retention.retentionDays)?.toISOString() ?? null,
    }
  }

  /** Live matches per guest: not removed, photo still in the project. */
  async liveCount(guestIds: string[], projectId: string) {
    if (!guestIds.length) return new Map<string, number>()
    const rows = await this.prisma.$queryRaw<{ guest: string; n: number }[]>`
      SELECT m.face_guest_id AS guest, COUNT(*)::int AS n FROM face_matches m
      JOIN photos p ON p.id = m.photo_id AND p.deleted_at IS NULL AND p.selection_id = ${projectId}::uuid
      WHERE m.removed = false AND m.doubtful = false AND m.face_guest_id = ANY(${guestIds}::uuid[])
      GROUP BY m.face_guest_id`
    return new Map(rows.map((r) => [r.guest, r.n]))
  }

  async guests(studioId: string, projectId: string, q: { search?: string; side?: string; status?: string }) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    const digits = q.search?.replace(/\D/g, '')
    const found = await this.prisma.faceGuest.findMany({
      where: {
        faceEventId: e.id,
        ...(q.side ? { side: q.side } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.search ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, ...(digits ? [{ phone: { contains: digits } }] : [])] } : {}),
      },
      orderBy: { createdAt: 'asc' },
    })
    // Newest first, but people sharing a number stay together: the first one, then the others right below.
    const byPhone = new Map<string, typeof found>()
    for (const g of found) byPhone.set(g.phone, [...(byPhone.get(g.phone) ?? []), g])
    const rows = [...byPhone.values()].reverse().flat()
    const counts = await this.liveCount(
      rows.map((r) => r.id),
      e.projectId,
    )
    const unclear = new Set<string>()
    const read = await this.prisma.faceGuestFace.findMany({ where: { faceGuestId: { in: rows.map((r) => r.id) }, descriptor: null, descriptor2: null }, select: { faceGuestId: true, selfieKey: true } })
    for (const f of read) if (rows.some((r) => r.id === f.faceGuestId && r.selfieKey === f.selfieKey)) unclear.add(f.faceGuestId)
    return rows.map((g) => ({ ...this.guestDto({ ...g, _count: { matches: counts.get(g.id) ?? 0 } }, e.projectId, { eventDate: e.project.event.date, retentionDays: e.retentionDays }), ...(unclear.has(g.id) ? { selfieUnclear: true } : {}) }))
  }

  private async guest(studioId: string, projectId: string, guestId: string) {
    const e = await this.event(studioId, projectId)
    const g = await this.prisma.faceGuest.findFirst({ where: { id: guestId, faceEventId: e.id } })
    if (!g) throw notFound('Guest')
    return { e, g }
  }

  async selfie(studioId: string, projectId: string, guestId: string, second = false) {
    assertFaceOn()
    const { g } = await this.guest(studioId, projectId, guestId)
    return this.readKey(second ? g.selfie2Key : g.selfieKey)
  }

  /** "Delete guest" (studio) and "Delete my data" (guest): selfie, matches, gallery link, the guest. */
  async deleteGuestData(g: Pick<FaceGuest, 'id' | 'selfieKey' | 'selfie2Key'>, by: string) {
    await this.storage.remove(g.selfieKey).catch(() => undefined)
    if (g.selfie2Key) await this.storage.remove(g.selfie2Key).catch(() => undefined)
    await this.prisma.facePerson.deleteMany({ where: { faceGuestId: g.id } })
    await this.prisma.faceGuest.delete({ where: { id: g.id } })
    this.log.log(`guest ${g.id} deleted (${by})`)
  }

  async deleteGuest(studioId: string, projectId: string, guestId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { g } = await this.guest(studioId, projectId, guestId)
    await this.deleteGuestData(g, 'studio')
  }

  // ---------------------------------------------------------------- review

  async review(studioId: string, projectId: string, guestId: string): Promise<FaceReviewDto> {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { e, g } = await this.guest(studioId, projectId, guestId)
    const matches = await this.prisma.faceMatch.findMany({ where: { faceGuestId: g.id, removed: false, doubtful: false }, orderBy: [{ similarity: 'desc' }, { createdAt: 'asc' }], omit: { descriptor: true } })
    const photos = await this.prisma.photo.findMany({ where: { id: { in: matches.map((m) => m.photoId) }, selectionId: e.projectId, deletedAt: null }, select: { id: true, fileId: true, thumbFileId: true } })
    const byId = new Map(photos.map((p) => [p.id, p]))
    const live = matches.filter((m) => byId.has(m.photoId))
    const items: FaceMatchDto[] = live.map((m) => ({
      id: m.id,
      photoId: m.photoId,
      similarity: m.similarity,
      source: m.source as 'ai' | 'manual',
      thumbUrl: fileUrls.studio(byId.get(m.photoId)!.thumbFileId ?? byId.get(m.photoId)!.fileId),
    }))
    return { guest: this.guestDto({ ...g, _count: { matches: live.length } }, e.projectId, { eventDate: e.project.event.date, retentionDays: e.retentionDays }), matches: items }
  }

  /** The project's photos, for "Add missed photos". */
  async projectPhotos(studioId: string, projectId: string, q: { folderId?: string; page: number }) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const e = await this.event(studioId, projectId)
    const where: Prisma.PhotoWhereInput = { selectionId: e.projectId, deletedAt: null, file: { mimeType: { startsWith: 'image/' } }, ...(q.folderId ? { folderId: q.folderId } : {}) }
    const [rows, total] = await Promise.all([
      this.prisma.photo.findMany({ where, orderBy: { position: 'asc' }, skip: (q.page - 1) * 60, take: 60, select: { id: true, fileId: true, thumbFileId: true, originalName: true } }),
      this.prisma.photo.count({ where }),
    ])
    return { data: rows.map((p) => ({ photoId: p.id, name: p.originalName, thumbUrl: fileUrls.studio(p.thumbFileId ?? p.fileId) })), meta: { page: q.page, limit: 60, total } }
  }

  private async afterReviewChange(g: FaceGuest) {
    // A change after review needs a new review; a sent guest stays Sent.
    if (g.status === 'SENT') return
    const n = await this.prisma.faceMatch.count({ where: { faceGuestId: g.id, removed: false, doubtful: false } })
    await this.prisma.faceGuest.update({ where: { id: g.id }, data: { status: n ? 'MATCHED' : 'WAITING' } })
  }

  async removeMatch(studioId: string, projectId: string, guestId: string, matchId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { g } = await this.guest(studioId, projectId, guestId)
    const m = await this.prisma.faceMatch.updateMany({ where: { id: matchId, faceGuestId: g.id }, data: { removed: true } })
    if (!m.count) throw notFound('Match')
    await this.afterReviewChange(g)
    return this.review(studioId, projectId, guestId)
  }

  async addMatches(studioId: string, projectId: string, guestId: string, photoIds: string[]) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { e, g } = await this.guest(studioId, projectId, guestId)
    const photos = await this.prisma.photo.findMany({ where: { id: { in: photoIds }, selectionId: e.projectId, deletedAt: null }, select: { id: true } })
    if (photos.length !== new Set(photoIds).size) throw badRequest('Choose photos of this event')
    for (const p of photos) {
      await this.prisma.faceMatch.upsert({
        where: { faceGuestId_photoId: { faceGuestId: g.id, photoId: p.id } },
        create: { faceGuestId: g.id, photoId: p.id, source: 'manual' },
        update: { removed: false, doubtful: false },
      })
    }
    await this.afterReviewChange(g)
    return this.review(studioId, projectId, guestId)
  }

  async markReviewed(studioId: string, projectId: string, guestId: string) {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { e, g } = await this.guest(studioId, projectId, guestId)
    const n = (await this.liveCount([g.id], e.projectId)).get(g.id) ?? 0
    if (!n) throw conflict('There are no photos to send. Add photos, or send “We couldn’t find your photos yet”.')
    if (g.status !== 'SENT') await this.prisma.faceGuest.update({ where: { id: g.id }, data: { status: 'REVIEWED' } })
    return this.review(studioId, projectId, guestId)
  }

  // ---------------------------------------------------------------- send

  /**
   * "Send": the same way reminders are sent today. Charges 1 WhatsApp credit, logs the message and
   * returns it to open in the studio's own WhatsApp. Photos are sent only after review; nothing is
   * ever sent automatically.
   */
  async send(studioId: string, userId: string, projectId: string, guestId: string, kind: 'photos' | 'not_found'): Promise<FaceSendResultDto> {
    await assertFaceEventAllowed(this.prisma, studioId, projectId)
    const { e, g } = await this.guest(studioId, projectId, guestId)
    const studioName = await this.selections.studioName(studioId)
    let text: string
    if (kind === 'photos') {
      if (g.status !== 'REVIEWED' && g.status !== 'SENT') throw conflict('Review this guest’s photos first, then send.')
      text = renderFaceMessage(e.messageTemplate, { name: g.name, event: e.project.event.title, gallery_link: this.galleryUrl(g.galleryToken), studio: studioName })
    } else {
      const n = (await this.liveCount([g.id], e.projectId)).get(g.id) ?? 0
      if (n > 0 && g.status !== 'WAITING') throw conflict('This guest has photos: review and send them instead.')
      text = renderFaceMessage(FACE_NOT_FOUND_MESSAGE, { name: g.name, event: e.project.event.title, gallery_link: '', studio: studioName })
    }
    const link = waLink(g.phone, text)
    await this.prisma.$transaction(async (tx) => {
      const message = await tx.whatsAppMessage.create({
        data: { studioId, templateKey: kind === 'photos' ? 'FACE_PHOTOS' : 'FACE_NOT_FOUND', toName: g.name, toPhone: g.phone, body: text, link, credits: MESSAGE_CREDIT_COST, status: 'SENT', refType: 'face_guest', refId: g.id },
      })
      // Throws INSUFFICIENT_CREDITS (rolling all of this back) when the balance is too low.
      await this.ledger.applyCredits(tx, studioId, -MESSAGE_CREDIT_COST, 'MESSAGE', { type: 'message', id: message.id })
      if (kind === 'photos') await tx.faceGuest.update({ where: { id: g.id }, data: { status: 'SENT', sentAt: new Date() } })
    })
    this.log.log(`${kind === 'photos' ? 'photos' : '“not found yet”'} sent to guest ${g.id} by ${userId}`)
    return { text, phone: g.phone, link }
  }

  // ---------------------------------------------------------------- admin

  async adminList(): Promise<FaceAdminRowDto[]> {
    assertFaceOn()
    const monthStart = new Date(`${toIstParts(new Date()).date.slice(0, 8)}01T00:00:00+05:30`)
    const [settings, total, month] = await Promise.all([
      this.prisma.faceStudioSetting.findMany(),
      this.prisma.$queryRaw<{ studio: string; n: number }[]>`SELECT e.studio_id AS studio, COUNT(*)::int AS n FROM face_people_photos p JOIN face_events e ON e.id = p.face_event_id WHERE p.scanned_at IS NOT NULL GROUP BY e.studio_id`,
      this.prisma.$queryRaw<{ studio: string; n: number }[]>`SELECT e.studio_id AS studio, COUNT(*)::int AS n FROM face_people_photos p JOIN face_events e ON e.id = p.face_event_id WHERE p.scanned_at >= ${monthStart} GROUP BY e.studio_id`,
    ])
    const ids = new Set([...settings.map((s) => s.studioId), ...total.map((t) => t.studio)])
    return Promise.all(
      [...ids].map(async (studioId) => {
        const caps = await faceCaps(this.prisma, studioId)
        return { studioId, disabled: caps.disabled, maxPerEvent: caps.maxPerEvent, maxPerMonth: caps.maxPerMonth, scannedTotal: total.find((t) => t.studio === studioId)?.n ?? 0, scannedThisMonth: month.find((t) => t.studio === studioId)?.n ?? 0 }
      }),
    )
  }

  async adminSet(adminId: string, studioId: string, b: { disabled: boolean; maxPerEvent: number; maxPerMonth: number }) {
    assertFaceOn()
    if (!(await this.prisma.studio.findUnique({ where: { id: studioId }, select: { id: true } }))) throw notFound('Studio')
    await this.prisma.faceStudioSetting.upsert({ where: { studioId }, create: { studioId, ...b, updatedById: adminId }, update: { ...b, updatedById: adminId } })
    return (await this.adminList()).find((r) => r.studioId === studioId)!
  }
}
