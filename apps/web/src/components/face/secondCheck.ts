// A second opinion from AuraFace, a stronger model. "Please check" photos it clearly agrees with become the
// guest's. Sure photos that were not a close match are looked at too, because with many photos a stranger can
// slip in: where it does not agree, the photo goes to "please check". Nothing is ever removed.

import type { FaceGuestPhotosDto, FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { AURA_KEEP, AURA_SURE, AURA_SURE_FOUND, auraNumbers, loadAura, similarity } from './aura'
import { fetchPicture, findFaces, findSelfieFaces } from './engine'

/** At most this many of a guest's sure photos are compared with, beside their own photo(s). */
const FOUND_REFERENCES = 4

type Photo = FaceGuestPhotosDto['photos'][number]

/** The face-matching of one photo is kept as [x, y, width, height] shares: AuraFace's numbers of the face there. */
async function faceIn(photo: Photo) {
  const [x, y, w, h] = photo.box
  const { canvas, found } = await findFaces(await fetchPicture(photo.url))
  const face = found.find(({ detection: { box } }) => {
    const cx = (box.x + box.width / 2) / canvas.width
    const cy = (box.y + box.height / 2) / canvas.height
    return cx >= x && cx <= x + w && cy >= y && cy <= y + h
  })
  return face ? auraNumbers(canvas, face.landmarks.positions) : null
}

/** The largest face of one of the guest's own photos. */
async function selfieFace(url: string) {
  const { canvas, found } = await findSelfieFaces(await fetchPicture(url))
  const [face] = [...found].sort((a, b) => b.detection.box.width * b.detection.box.height - a.detection.box.width * a.detection.box.height)
  return face ? auraNumbers(canvas, face.landmarks.positions) : null
}

/** Returns how many photos moved from "please check" to the guests. */
export async function secondCheck(projectId: string, onProgress?: (done: number, total: number) => void, stopped?: () => boolean) {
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
  await loadAura()
  let done = 0
  let added = 0
  for (const { guest, byFace } of work) {
    if (stopped?.()) break
    const own = await selfieFace(guest.selfieUrl).catch(() => null)
    // A second photo of the guest, when they sent one (there is none otherwise).
    const own2 = await selfieFace(`${guest.selfieUrl}2`).catch(() => null)
    const selfies = [own, own2].flatMap((numbers) => (numbers ? [numbers] : []))
    // Sure photos that need no second look stand in for the guest as they look at this event.
    const found: Float32Array[] = []
    for (const p of byFace.filter((p) => !p.doubtful && !p.check).slice(0, FOUND_REFERENCES)) {
      const numbers = await faceIn(p).catch(() => null)
      if (numbers) found.push(numbers)
    }
    const alike = (face: Float32Array, list: Float32Array[], needed: number) => list.some((r) => similarity(face, r) >= needed)
    const agreed: string[] = []
    const doubted: string[] = []
    // The sure ones first, so a stranger among them is out before the "please check" ones are compared.
    for (const p of [...byFace.filter((p) => !p.doubtful && p.check), ...byFace.filter((p) => p.doubtful)]) {
      if (stopped?.()) break
      onProgress?.(done++, total)
      const face = await faceIn(p).catch(() => null)
      if (!face) continue
      if (p.doubtful) {
        if (alike(face, selfies, AURA_SURE) || alike(face, found, AURA_SURE_FOUND)) agreed.push(p.photoId)
      } else if (!selfies.length || alike(face, selfies, AURA_KEEP) || alike(face, found, AURA_SURE_FOUND)) {
        // With no readable photo of the guest there is nothing to hold against it: it stays as it is.
        if (selfies.length) agreed.push(p.photoId)
      } else doubted.push(p.photoId)
    }
    for (let i = 0; i < Math.max(agreed.length, doubted.length); i += 500) {
      const doubtIds = doubted.slice(i, i + 500)
      added += (await api.post<{ added: number }>(`${base}/${guest.guestId}/second-check`, { photoIds: agreed.slice(i, i + 500), ...(doubtIds.length ? { doubtIds } : {}) })).added
    }
  }
  return added
}
