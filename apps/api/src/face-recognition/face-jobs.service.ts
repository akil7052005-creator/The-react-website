import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { faceRetentionEnd } from '@weddyzone/shared'
import { config } from '../config'
import { PrismaService } from '../prisma/prisma.service'
import { FaceService } from './face.service'

// Face Recognition background work, on a timer like the app's other jobs (JOBS_ENABLED), with its state in
// the database so a restart loses nothing. Faces are found by the studio's browser (the People page), so
// only housekeeping runs here:
//  - clean-up: a photo deleted from Upload & Download loses its faces and matches.
//  - retention: after the event's retention days, selfies, face data and galleries are deleted.
// Photos are only read, never changed.

const MINUTE = 60_000

@Injectable()
export class FaceJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('FaceJobs')
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly faces: FaceService,
  ) {}

  onApplicationBootstrap() {
    const c = config()
    // Flag off: no timer at all.
    if (!c.FACE_RECOGNITION_ENABLED || !c.JOBS_ENABLED || c.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), MINUTE)
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    if (this.running) return
    this.running = true
    try {
      await this.cleanup()
      await this.retention()
    } catch (e) {
      this.log.error(`tick failed: ${(e as Error).message}`)
    } finally {
      this.running = false
    }
  }

  /** Photos deleted from Upload & Download (or moved out of the project): their faces and matches go. */
  async cleanup() {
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
    if (stale) this.log.log(`clean-up: ${stale} matches of deleted photos removed`)
    return { matches: stale }
  }

  /** After the retention days: selfies, face records, matches and gallery links are deleted. */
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
