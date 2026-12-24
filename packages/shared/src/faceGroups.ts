// Which of an event's faces are one person (the Accurate engine). Large photo apps group the faces first and name the
// groups after: one person's faces at one event are far more like each other than like their registration photo, so
// the few that are clearly the guest bring the turned, blurred and badly lit ones along.
//
// Measured on simulated events (public photos, 60 guests, about 6,700 faces), against the second look alone at the
// same number of wrong photos (at most one more per event): with a registration photo that looks much less like the
// guest than usual, 3 more of their photos in 100 are matched and 8 more found at all ("please check" included); with
// one that looks a little less like them, 2 and 3; with a good one, next to nothing. The limits below are those of
// plain readings plus 0.02, as for every comparison with a registration photo (see faceAccurate.ts).

import { FACE_AURA_CHECK, FACE_AURA_SURE, FACE_AURA_TIE, ownSimilarity, refusedFor, type AuraAllocation, type AuraFace, type AuraGuest } from './faceAccurate'

/** Two groups of faces are one person when their faces are at least this alike on average. */
export const FACE_AURA_GROUP = 0.45
/** A group is judged by this many of its faces most like a guest's registration photo (their average)... */
export const FACE_AURA_GROUP_TOP = 3
/**
 * ...or by this share of them, when that is more. A relative who is not registered can be in hundreds of photos, and in
 * a group that large a few faces look like the guest by chance: judged by 3 faces the whole group went to the guest
 * (simulated with the public photos of two brothers, one registered: 107 wrong "please check" faces per event, against
 * 25 judged by a tenth of the group). Groups of up to 30 faces are judged by 3, as before.
 */
export const FACE_AURA_GROUP_TOP_SHARE = 0.1
/** A group averaging at least this is the guest's: its faces are "please check"... */
export const FACE_AURA_GROUP_CHECK = 0.43
/** ...and sure from this average. */
export const FACE_AURA_GROUP_SURE = 0.48

/**
 * Groups of faces that are one person, from the pairs [i, j, likeness, ...] of alike faces: the most alike pair first, two
 * groups join when the average likeness across them is `min` or more (the sum of a group's numbers gives it at once).
 * `photo[i]` is the photo face i is in: two faces of one photo are two people, so their groups never join.
 * Only groups of two faces or more are returned.
 */
export function groupFaces(all: Float32Array, size: number, photo: ArrayLike<number>, pairs: number[], min = FACE_AURA_GROUP): number[][] {
  const count = all.length / size
  const root = Array.from({ length: count }, (_, i) => i)
  const find = (i: number) => {
    while (root[i] !== i) {
      root[i] = root[root[i]]
      i = root[i]
    }
    return i
  }
  const groups = new Map<number, { sum: Float64Array; faces: number[]; photos: Set<number> }>()
  const group = (r: number) => {
    let g = groups.get(r)
    if (!g) groups.set(r, (g = { sum: Float64Array.from(all.subarray(r * size, (r + 1) * size)), faces: [r], photos: new Set([photo[r]]) }))
    return g
  }
  const order = Array.from({ length: pairs.length / 3 }, (_, k) => k * 3).sort((a, b) => pairs[b + 2] - pairs[a + 2])
  for (const k of order) {
    let a = find(pairs[k])
    let b = find(pairs[k + 1])
    if (a === b) continue
    if (group(a).faces.length < group(b).faces.length) [a, b] = [b, a]
    const big = group(a)
    const small = group(b)
    if ([...small.photos].some((p) => big.photos.has(p))) continue
    let sum = 0
    for (let i = 0; i < size; i++) sum += big.sum[i] * small.sum[i]
    if (sum / (big.faces.length * small.faces.length) < min) continue
    root[b] = a
    for (let i = 0; i < size; i++) big.sum[i] += small.sum[i]
    big.faces.push(...small.faces)
    small.photos.forEach((p) => big.photos.add(p))
    groups.delete(b)
  }
  return [...groups.values()].filter((g) => g.faces.length > 1).map((g) => g.faces)
}

/**
 * Which guest each group of faces is, and so what each of its faces is. A group is a guest's when its faces most like
 * the guest's registration photo (FACE_AURA_GROUP_TOP of them, or FACE_AURA_GROUP_TOP_SHARE of a large group) average
 * FACE_AURA_GROUP_CHECK or more, and no other guest's average is nearly as high. Small faces don't count towards that
 * (they do join and follow the group). The likeness reported for a face is at least the limit of what it is called,
 * since that is what the group vouches for.
 */
export function allocateGroups(faces: AuraFace[], groups: number[][], guests: AuraGuest[]): AuraAllocation[] {
  const out: AuraAllocation[] = []
  for (const members of groups) {
    const naming = members.map((i) => !faces[i].small)
    if (!naming.includes(true)) continue
    let first = { score: -Infinity, guest: -1, own: [] as number[], refused: [] as boolean[] }
    let second = -Infinity
    const count = Math.max(FACE_AURA_GROUP_TOP, Math.ceil(naming.filter(Boolean).length * FACE_AURA_GROUP_TOP_SHARE))
    for (let g = 0; g < guests.length; g++) {
      // A face the studio's "not this person" rules out for this guest neither names the group nor counts for it.
      const refused = members.map((i) => refusedFor(faces[i], guests[g]))
      // A group with more than a quarter of its faces ruled out for this guest is the person the studio rejected.
      if (refused.filter(Boolean).length * 4 > members.length) continue
      const own = members.map((i) => ownSimilarity(faces[i], guests[g]))
      const top = own.filter((_, i) => naming[i] && !refused[i]).sort((a, b) => b - a).slice(0, count)
      if (!top.length) continue
      const score = top.reduce((a, b) => a + b, 0) / top.length
      if (score > first.score) {
        second = first.score
        first = { score, guest: g, own, refused }
      } else if (score > second) second = score
    }
    if (first.score < FACE_AURA_GROUP_CHECK || first.score - second < FACE_AURA_TIE) continue
    // The likeness sent is at least the limit of what the face is called: the server judges by it.
    members.forEach((face, i) => {
      if (first.refused[i]) return
      const doubtful = first.score < FACE_AURA_GROUP_SURE || Boolean(faces[face].low)
      out.push({ face, guest: guests[first.guest].id, doubtful, own: first.own[i], sim: Math.max(first.own[i], doubtful ? FACE_AURA_CHECK : FACE_AURA_SURE) })
    })
  }
  return out
}
