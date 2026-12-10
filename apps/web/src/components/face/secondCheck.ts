// The "please check" photos get a second opinion from AuraFace. Where it clearly agrees that the face is
// the guest's, the photo becomes theirs. It only ever moves a photo up: nothing is taken away, and what it
// does not agree with stays waiting for the studio.

import type { FaceGuestPhotosDto, FacePeopleDto } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { AURA_SURE, AURA_SURE_FOUND, auraNumbers, loadAura, similarity } from './aura'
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
  const waiting = guests.filter((g) => g.doubtful > 0 && !g.selfieUnclear)
  const total = waiting.reduce((t, g) => t + g.doubtful, 0)
  if (!total) return 0
  onProgress?.(0, total)
  await loadAura()
  let done = 0
  let added = 0
  for (const guest of waiting) {
    if (stopped?.()) break
    const { photos } = await api.get<FaceGuestPhotosDto>(`${base}/${guest.guestId}`)
    // By their face only: a "possible match" by clothes is left to the studio.
    const byFace = photos.filter((p) => p.basis === 'face' && p.box?.length >= 4)
    const open = byFace.filter((p) => p.doubtful)
    if (!open.length) continue
    const own = await selfieFace(guest.selfieUrl).catch(() => null)
    // A second photo of the guest, when they sent one (there is none otherwise).
    const own2 = await selfieFace(`${guest.selfieUrl}2`).catch(() => null)
    const references = [own, own2].flatMap((numbers) => (numbers ? [{ numbers, needed: AURA_SURE }] : []))
    for (const p of byFace.filter((p) => !p.doubtful).slice(0, FOUND_REFERENCES)) {
      const numbers = await faceIn(p).catch(() => null)
      if (numbers) references.push({ numbers, needed: AURA_SURE_FOUND })
    }
    const agreed: string[] = []
    for (const p of open) {
      if (stopped?.()) break
      onProgress?.(done++, total)
      const face = await faceIn(p).catch(() => null)
      if (face && references.some((r) => similarity(face, r.numbers) >= r.needed)) agreed.push(p.photoId)
    }
    if (agreed.length) added += (await api.post<{ added: number }>(`${base}/${guest.guestId}/second-check`, { photoIds: agreed })).added
  }
  return added
}
