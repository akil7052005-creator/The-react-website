// A second opinion from AuraFace, a stronger model. "Please check" photos it clearly agrees with become the
// guest's. Sure photos that were not a close match are looked at too, because with many photos a stranger can
// slip in: where it does not agree, the photo goes to "please check". Nothing is ever removed.

import type { FaceGuestPhotosDto, FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { AURA_KEEP, AURA_SURE, AURA_SURE_FOUND, auraNumbers, closeAura, loadAura, similarity } from './aura'
import { fetchPicture, findFaces, findSelfieFaces } from './engine'

/** At most this many of a guest's sure photos are compared with, beside their own photo(s). */
const FOUND_REFERENCES = 4

type Photo = FaceGuestPhotosDto['photos'][number]

/** Faces are found one picture at a time (the finder uses the graphics card); only the second model does several. */
let finding: Promise<unknown> = Promise.resolve()
function findInTurn(url: string) {
  const picture = fetchPicture(url)
  picture.catch(() => undefined)
  const found = finding.then(async () => findFaces(await picture))
  finding = found.catch(() => undefined)
  return found
}

/** `job` for every item, `lanes` of them at a time; no new one is started once `stopped`. */
async function inLanes<T>(items: T[], lanes: number, job: (item: T) => Promise<void>, stopped?: () => boolean) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(lanes, items.length) }, async () => {
      while (next < items.length && !stopped?.()) await job(items[next++])
    }),
  )
}

type Numbers = Float32Array | null
/** AuraFace's numbers already worked out, by photo and face (or by guest photo). A failure is not kept, so it is tried again. */
type Memory = { faces: Map<string, Promise<Numbers>>; selfies: Map<string, Promise<Numbers>> }

function once(cache: Map<string, Promise<Numbers>>, key: string, make: () => Promise<Numbers>) {
  let hit = cache.get(key)
  if (!hit) {
    hit = make()
    cache.set(key, hit)
    hit.catch(() => cache.delete(key))
  }
  return hit
}

/**
 * For a run of checks one after the other (an upload repeats the check while it keeps adding photos): the second
 * model stays loaded between them, and what it already worked out is not worked out again. The same picture and
 * the same face always give the same numbers, so the result of every check is exactly what it would be without
 * this; only the repeated work is skipped. Call close() when the last check is done.
 */
export function createSecondCheckSession() {
  const memory: Memory = { faces: new Map(), selfies: new Map() }
  let size = 0
  let opened = false
  return {
    memory,
    async open() {
      if (!opened) {
        size = (await loadAura()) || 1
        opened = true
      }
      return size
    },
    close() {
      if (opened) {
        opened = false
        closeAura()
      }
    },
  }
}
export type SecondCheckSession = ReturnType<typeof createSecondCheckSession>

/** The face-matching of one photo is kept as [x, y, width, height] shares: AuraFace's numbers of the face there. */
function faceIn(photo: Photo, memory: Memory) {
  return once(memory.faces, `${photo.photoId}:${photo.box.join(',')}`, async () => {
    const [x, y, w, h] = photo.box
    const { canvas, found } = await findInTurn(photo.url)
    const face = found.find(({ detection: { box } }) => {
      const cx = (box.x + box.width / 2) / canvas.width
      const cy = (box.y + box.height / 2) / canvas.height
      return cx >= x && cx <= x + w && cy >= y && cy <= y + h
    })
    return face ? auraNumbers(canvas, face.landmarks.positions) : null
  })
}

/** The largest face of one of the guest's own photos. */
function selfieFace(url: string, memory: Memory) {
  return once(memory.selfies, url, async () => {
    const { canvas, found } = await findSelfieFaces(await fetchPicture(url))
    const [face] = [...found].sort((a, b) => b.detection.box.width * b.detection.box.height - a.detection.box.width * a.detection.box.height)
    return face ? auraNumbers(canvas, face.landmarks.positions) : null
  })
}

/**
 * Returns how many photos moved from "please check" to the guests.
 * `session`: when several checks follow one another, the model stays loaded and nothing is worked out twice.
 */
export async function secondCheck(projectId: string, onProgress?: (done: number, total: number) => void, stopped?: () => boolean, session?: SecondCheckSession) {
  const memory = session?.memory ?? { faces: new Map(), selfies: new Map() }
  const base = `/face-recognition/${projectId}/people`
  const { guests } = await api.get<FacePeopleDto>(base)
  // What there is to look at, guest by guest. By their face only: a "possible match" by clothes is left to the studio.
  const work: { guest: FacePeopleDto['guests'][number]; byFace: Photo[] }[] = []
  for (const guest of guests.filter((g) => !g.selfieUnclear && (g.doubtful > 0 || g.photos > 0))) {
    if (stopped?.()) return 0
    const { photos } = await api.get<FaceGuestPhotosDto>(`${base}/${guest.guestId}`)
    const byFace = photos.filter((p) => p.basis === 'face' && p.box?.length >= 4)
    if (byFace.some((p) => p.doubtful || p.check)) work.push({ guest, byFace })
  }
  const total = work.reduce((t, w) => t + w.byFace.filter((p) => p.doubtful || p.check).length, 0)
  if (!total) return 0
  onProgress?.(0, total)
  const lanes = session ? await session.open() : (await loadAura()) || 1
  let done = 0
  let added = 0
  try {
    for (const { guest, byFace } of work) {
      if (stopped?.()) break
      const own = await selfieFace(guest.selfieUrl, memory).catch(() => null)
      // A second photo of the guest, when they sent one (there is none otherwise).
      const own2 = await selfieFace(`${guest.selfieUrl}2`, memory).catch(() => null)
      const selfies = [own, own2].flatMap((numbers) => (numbers ? [numbers] : []))
      // Sure photos that need no second look stand in for the guest as they look at this event.
      const found: Float32Array[] = []
      const references = byFace.filter((p) => !p.doubtful && !p.check).slice(0, FOUND_REFERENCES)
      await inLanes(references, lanes, async (p) => {
        const numbers = await faceIn(p, memory).catch(() => null)
        if (numbers) found.push(numbers)
      })
      const alike = (face: Float32Array, list: Float32Array[], needed: number) => list.some((r) => similarity(face, r) >= needed)
      const agreed: string[] = []
      const doubted: string[] = []
      // The sure ones that need a second look, then the "please check" ones; none is used to judge another.
      const waiting = [...byFace.filter((p) => !p.doubtful && p.check), ...byFace.filter((p) => p.doubtful)]
      await inLanes(
        waiting,
        lanes,
        async (p) => {
          onProgress?.(done++, total)
          const face = await faceIn(p, memory).catch(() => null)
          if (!face) return
          if (p.doubtful) {
            if (alike(face, selfies, AURA_SURE) || alike(face, found, AURA_SURE_FOUND)) agreed.push(p.photoId)
          } else if (!selfies.length || alike(face, selfies, AURA_KEEP) || alike(face, found, AURA_SURE_FOUND)) {
            // With no readable photo of the guest there is nothing to hold against it: it stays as it is.
            if (selfies.length) agreed.push(p.photoId)
          } else doubted.push(p.photoId)
        },
        stopped,
      )
      for (let i = 0; i < Math.max(agreed.length, doubted.length); i += 500) {
        const doubtIds = doubted.slice(i, i + 500)
        added += (await api.post<{ added: number }>(`${base}/${guest.guestId}/second-check`, { photoIds: agreed.slice(i, i + 500), ...(doubtIds.length ? { doubtIds } : {}) })).added
      }
    }
  } finally {
    // In a run of checks the model stays loaded; the session lets it go after the last one.
    if (!session) closeAura()
  }
  return added
}
