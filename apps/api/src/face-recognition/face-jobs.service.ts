import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import type { FaceEvent, FaceGuest } from '@prisma/client'
import { faceRetentionEnd, toIstParts } from '@weddyzone/shared'
import { notFound } from '../common/errors'
import { config } from '../config'
import { StorageService } from '../infra/storage.service'
import { PrismaService } from '../prisma/prisma.service'
import { readAll } from '../selections/previews.service'
import { faceCaps, facePeopleOn, faceUnavailable } from './face-access'
import { FACE_PROVIDER, FaceProviderBusy, type FaceProvider } from './face-provider'
import { FaceService } from './face.service'

// Face Recognition background work, on a timer like the app's other jobs (JOBS_ENABLED), with its
// state in the database so a restart loses nothing:
//  - scan jobs: a few photos per tick (rate-limited), each read and sent to the provider once; retried
//    when the provider is busy; progress saved after every photo. 5,000+ photos just take more ticks.
//  - matching: after a scan, every guest of the event is searched again; a new guest is searched at
//    registration (FacePublicService).
//  - auto-scan: new photos in the chosen folders start a scan by themselves (when the studio asked).
//  - clean-up: a photo deleted from Upload & Download loses its faces and matches.
//  - retention: after the event's retention days, selfies, face data and galleries are deleted.
// Photos are only read, never changed.

const TICK_MS = 5_000
/** Photos sent to the provider per tick, and in parallel. */
const PER_TICK = 12
const PARALLEL = 4
const MAX_ATTEMPTS = 3
const MINUTE = 60_000

@Injectable()
export class FaceJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('FaceJobs')
  private timer: NodeJS.Timeout | null = null
  private running = false
  private lastSlow = 0

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly faces: FaceService,
    @Inject(FACE_PROVIDER) private readonly provider: FaceProvider,
  ) {}

  onApplicationBootstrap() {
    const c = config()
    // Flag off: no timer at all.
    if (!c.FACE_RECOGNITION_ENABLED || !c.JOBS_ENABLED || c.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), TICK_MS)
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      // People mode: the studio's browser does the scanning; only clean-up and retention run here.
      if (!facePeopleOn()) await this.runScans()
      if (Date.now() - this.lastSlow > MINUTE) {
        this.lastSlow = Date.now()
        if (!facePeopleOn()) await this.autoScan()
        await this.cleanup()
        await this.retention()
      }
    } catch (e) {
      this.log.error(`tick failed: ${(e as Error).message}`)
    } finally {
      this.running = false
    }
  }

  // ---------------------------------------------------------------- scan jobs

  /** "Scan now": one job per event at a time; already-scanned photos are skipped. */
  async startScan(studioId: string, projectId: string) {
    const dto = await this.faces.get(studioId, projectId)
    if (facePeopleOn()) throw notFound('Page')
    const e = await this.prisma.faceEvent.findUniqueOrThrow({ where: { projectId: dto.projectId } })
    const busy = await this.prisma.faceScanJob.findFirst({ where: { faceEventId: e.id, status: { in: ['QUEUED', 'RUNNING'] } } })
    if (busy) return this.faces.get(studioId, projectId)
    const total = await this.faces.unscannedCount(e)
    await this.prisma.faceScanJob.create({ data: { faceEventId: e.id, total, status: total ? 'QUEUED' : 'DONE', finishedAt: total ? null : new Date() } })
    this.log.log(`scan queued for project ${projectId}: ${total} photos`)
    if (!total) await this.matchEvent(e)
    else this.kick()
    return this.faces.get(studioId, projectId)
  }

  /** "Scan now" starts at once instead of waiting for the next tick; with the job timer off (JOBS_ENABLED=false,
   *  e.g. a local run) it keeps going until the queued scans are finished. Tests call runScans themselves. */
  private kick() {
    if (config().NODE_ENV === 'test') return
    void (async () => {
      for (let i = 0; i < 2000; i++) {
        await this.tick()
        if (this.timer) return
        if (!(await this.prisma.faceScanJob.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }))) return
        await new Promise((r) => setTimeout(r, 1000))
      }
    })().catch((err: Error) => this.log.error(`scan failed: ${err.message}`))
  }

  /** Works through queued scans. Tests call it directly. */
  async runScans(limit = PER_TICK) {
    const jobs = await this.prisma.faceScanJob.findMany({ where: { status: { in: ['QUEUED', 'RUNNING'] } }, include: { event: true }, orderBy: { createdAt: 'asc' }, take: 5 })
    for (const job of jobs) await this.step(job, job.event, limit)
  }

  private monthStart() {
    return new Date(`${toIstParts(new Date()).date.slice(0, 8)}01T00:00:00+05:30`)
  }

  private async step(job: { id: string; status: string; startedAt: Date | null }, e: FaceEvent, limit: number) {
    const fail = (error: string) => this.prisma.faceScanJob.update({ where: { id: job.id }, data: { status: 'FAILED', error, finishedAt: new Date() } })
    if (e.purgedAt || (await faceUnavailable(this.prisma, e.studioId))) return fail('Face Recognition isn’t available for this studio (VIP plan, or turned off by Wedmanage).')
    if (!this.provider.configured()) return fail('Face recognition isn’t set up on the server yet.')
    if (job.status === 'QUEUED') await this.prisma.faceScanJob.update({ where: { id: job.id }, data: { status: 'RUNNING', startedAt: job.startedAt ?? new Date() } })

    const caps = await faceCaps(this.prisma, e.studioId)
    const [eventScanned, monthScanned] = await Promise.all([
      this.prisma.facePhoto.count({ where: { faceEventId: e.id, scannedAt: { not: null } } }),
      this.prisma.facePhoto.count({ where: { scannedAt: { gte: this.monthStart() }, event: { studioId: e.studioId } } }),
    ])
    const room = Math.min(caps.maxPerEvent - eventScanned, caps.maxPerMonth - monthScanned)
    const settled = await this.prisma.facePhoto.findMany({ where: { faceEventId: e.id, OR: [{ scannedAt: { not: null } }, { attempts: { gte: MAX_ATTEMPTS } }] }, select: { photoId: true } })
    const todo = await this.prisma.photo.findMany({
      where: { ...this.faces.scanWhere(e), id: { notIn: settled.map((s) => s.photoId) } },
      include: { file: true },
      orderBy: { position: 'asc' },
      take: Math.max(0, Math.min(limit, room)),
    })
    if (!todo.length) {
      if (room <= 0 && (await this.faces.unscannedCount(e)) > 0) {
        return fail(eventScanned >= caps.maxPerEvent ? `This event reached its limit of ${caps.maxPerEvent.toLocaleString('en-IN')} scanned photos.` : `Your studio reached this month’s limit of ${caps.maxPerMonth.toLocaleString('en-IN')} scanned photos.`)
      }
      await this.prisma.faceScanJob.update({ where: { id: job.id }, data: { status: 'DONE', finishedAt: new Date() } })
      this.log.log(`scan done for event ${e.id}`)
      await this.matchEvent(e)
      return
    }
    await this.provider.ensureCollection(e.collectionId)
    let busy = false
    for (let i = 0; i < todo.length && !busy; i += PARALLEL) {
      const results = await Promise.all(todo.slice(i, i + PARALLEL).map((p) => this.scanOne(e, p.id, p.file.storageKey)))
      busy = results.includes('busy')
      const counted = results.filter((r) => r !== 'busy').length
      if (counted) await this.prisma.faceScanJob.update({ where: { id: job.id }, data: { done: { increment: counted } } })
    }
  }

  /** Reads one photo (its online preview) and indexes its faces. "busy" = try again next tick. */
  private async scanOne(e: FaceEvent, photoId: string, storageKey: string): Promise<'ok' | 'failed' | 'busy'> {
    try {
      const stream = await this.storage.open(storageKey)
      if (!stream) throw new Error('photo file missing')
      const faceIds = await this.provider.indexPhoto(e.collectionId, await readAll(stream), photoId)
      await this.prisma.facePhoto.upsert({
        where: { faceEventId_photoId: { faceEventId: e.id, photoId } },
        create: { faceEventId: e.id, photoId, scannedAt: new Date(), faceIds, faceCount: faceIds.length, attempts: 1 },
        update: { scannedAt: new Date(), faceIds, faceCount: faceIds.length, attempts: { increment: 1 }, error: null },
      })
      return 'ok'
    } catch (err) {
      if (err instanceof FaceProviderBusy) return 'busy'
      const row = await this.prisma.facePhoto.upsert({
        where: { faceEventId_photoId: { faceEventId: e.id, photoId } },
        create: { faceEventId: e.id, photoId, attempts: 1, error: (err as Error).message.slice(0, 300) },
        update: { attempts: { increment: 1 }, error: (err as Error).message.slice(0, 300) },
      })
      this.log.warn(`scan of photo ${photoId} failed (${row.attempts}/${MAX_ATTEMPTS}): ${(err as Error).message}`)
      return row.attempts >= MAX_ATTEMPTS ? 'failed' : 'busy'
    }
  }

  // ---------------------------------------------------------------- matching

  /** Searches every guest of an event again (after a scan). */
  async matchEvent(e: FaceEvent) {
    const guests = await this.prisma.faceGuest.findMany({ where: { faceEventId: e.id } })
    for (const g of guests) await this.matchGuest(e, g).catch((err: Error) => this.log.warn(`matching guest ${g.id} failed: ${err.message}`))
  }

  /**
   * One guest's selfie against the event's collection. New AI matches are added; removed ones stay
   * removed; manual ones stay. Before review, AI matches no longer found (e.g. a stricter threshold)
   * are dropped. Reviewed and sent guests keep their status.
   */
  async matchGuest(e: FaceEvent, g: FaceGuest) {
    const scanned = await this.prisma.facePhoto.findMany({ where: { faceEventId: e.id, scannedAt: { not: null }, faceCount: { gt: 0 } }, select: { photoId: true, faceIds: true } })
    if (!scanned.length) return
    const byFace = new Map<string, string>()
    for (const p of scanned) for (const f of p.faceIds as string[]) byFace.set(f, p.photoId)
    const selfieStream = await this.storage.open(g.selfieKey)
    if (!selfieStream) return
    const found = await this.provider.searchBySelfie(e.collectionId, await readAll(selfieStream), e.threshold)
    const best = new Map<string, number>()
    for (const m of found) {
      const photoId = byFace.get(m.faceId)
      if (photoId) best.set(photoId, Math.max(best.get(photoId) ?? 0, m.similarity))
    }
    await this.prisma.$transaction(async (tx) => {
      for (const [photoId, similarity] of best) {
        await tx.faceMatch.upsert({ where: { faceGuestId_photoId: { faceGuestId: g.id, photoId } }, create: { faceGuestId: g.id, photoId, similarity, source: 'ai' }, update: { similarity } })
      }
      if (g.status === 'WAITING' || g.status === 'MATCHED') {
        await tx.faceMatch.deleteMany({ where: { faceGuestId: g.id, source: 'ai', removed: false, photoId: { notIn: [...best.keys()] } } })
        const n = await tx.faceMatch.count({ where: { faceGuestId: g.id, removed: false } })
        await tx.faceGuest.update({ where: { id: g.id }, data: { status: n ? 'MATCHED' : 'WAITING', searchedAt: new Date() } })
      } else {
        await tx.faceGuest.update({ where: { id: g.id }, data: { searchedAt: new Date() } })
      }
    })
    this.log.log(`guest ${g.id}: ${best.size} photos found`)
  }

  /** "Find photos" for one guest (studio). */
  async findForGuest(studioId: string, projectId: string, guestId: string) {
    await this.faces.get(studioId, projectId) // flag, VIP, ownership
    const e = await this.prisma.faceEvent.findUniqueOrThrow({ where: { projectId } })
    const g = await this.prisma.faceGuest.findFirst({ where: { id: guestId, faceEventId: e.id } })
    if (!g) return null
    if (!facePeopleOn() && this.provider.configured()) await this.matchGuest(e, g)
    return g.id
  }

  // ---------------------------------------------------------------- auto-scan, clean-up, retention

  /** New photos in the chosen folders of an auto-scan event start a scan. */
  async autoScan() {
    const events = await this.prisma.faceEvent.findMany({ where: { autoScan: true, purgedAt: null, project: { deletedAt: null } } })
    for (const e of events) {
      if (await this.prisma.faceScanJob.findFirst({ where: { faceEventId: e.id, status: { in: ['QUEUED', 'RUNNING'] } } })) continue
      if (await faceUnavailable(this.prisma, e.studioId)) continue
      const total = await this.faces.unscannedCount(e)
      if (total) {
        await this.prisma.faceScanJob.create({ data: { faceEventId: e.id, total } })
        this.log.log(`auto-scan queued for event ${e.id}: ${total} new photos`)
      }
    }
  }

  /** Photos deleted from Upload & Download (or moved out of the project): their faces and matches go. */
  async cleanup() {
    const gone = await this.prisma.$queryRaw<{ id: string; event: string; photo: string; faces: string[] }[]>`
      SELECT fp.id, fp.face_event_id AS event, fp.photo_id AS photo, fp.face_ids AS faces
      FROM face_photos fp JOIN face_events e ON e.id = fp.face_event_id
      LEFT JOIN photos p ON p.id = fp.photo_id AND p.deleted_at IS NULL AND p.selection_id = e.project_id
      WHERE p.id IS NULL LIMIT 500`
    for (const r of gone) {
      const e = await this.prisma.faceEvent.findUnique({ where: { id: r.event }, select: { collectionId: true } })
      if (e && r.faces?.length) await this.provider.deleteFaces(e.collectionId, r.faces).catch(() => undefined)
      await this.prisma.facePhoto.delete({ where: { id: r.id } }).catch(() => undefined)
    }
    // People mode data of deleted photos, and groups left empty.
    await this.prisma.$executeRaw`
      DELETE FROM face_person_faces f USING face_people fp, face_events e
      WHERE fp.id = f.face_person_id AND e.id = fp.face_event_id
        AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id = f.photo_id AND p.deleted_at IS NULL AND p.selection_id = e.project_id)`
    await this.prisma.$executeRaw`
      DELETE FROM face_people_photos s USING face_events e
      WHERE e.id = s.face_event_id
        AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id = s.photo_id AND p.deleted_at IS NULL AND p.selection_id = e.project_id)`
    await this.prisma.$executeRaw`DELETE FROM face_people fp WHERE NOT EXISTS (SELECT 1 FROM face_person_faces f WHERE f.face_person_id = fp.id)`
    const stale = await this.prisma.$executeRaw`
      DELETE FROM face_matches m USING face_guests g, face_events e
      WHERE g.id = m.face_guest_id AND e.id = g.face_event_id
        AND NOT EXISTS (SELECT 1 FROM photos p WHERE p.id = m.photo_id AND p.deleted_at IS NULL AND p.selection_id = e.project_id)`
    if (gone.length || stale) this.log.log(`clean-up: ${gone.length} deleted photos' faces, ${stale} matches removed`)
    return { photos: gone.length, matches: stale }
  }

  /** After the retention days: selfies, the collection, face records, matches and gallery links are deleted. */
  async retention(now = new Date()) {
    const events = await this.prisma.faceEvent.findMany({ where: { purgedAt: null }, include: { project: { include: { event: { select: { date: true } } } } } })
    let purged = 0
    for (const e of events) {
      if (faceRetentionEnd(e.project.event.date, e.retentionDays) > now) continue
      await this.faces.purge(e)
      await this.prisma.faceEvent.update({ where: { id: e.id }, data: { purgedAt: now, enabled: false, coverKey: null } })
      this.log.log(`retention: event ${e.id} purged`)
      purged++
    }
    return purged
  }
}
