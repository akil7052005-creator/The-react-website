// Face Recognition's "Accurate engine" (beta): the studio's browser finds the faces with YuNet and reads them with
// AuraFace (512 numbers), compares them with the guests' registration photos right there, and sends only the
// photos that are a guest's. The faces of everyone else never leave the browser. Two faces are compared by
// their cosine similarity (both of length 1): 1 = the same person, around 0 = strangers.
//
// The limits come from public test photos, and they matter most for the faces your guests really have. AuraFace was
// trained mostly on Western faces, so strangers look more alike to it among Indian faces. Measured on pairs of
// different people (FairFace: 698 Indian women, 702 Indian men, 1,400 White; clear, and shrunk to an 80 px face), the
// share of strangers that scored at least:
//                        0.36      0.40      0.42      0.48
//   Indian women         1.06 %    0.35 %    0.21 %    0.042 %
//   Indian men           0.51 %    0.17 %    0.10 %    0.022 %
//   White                0.15 %    0.06 %    0.04 %    0.013 %
// (the public LFW set the first limits, 0.36 and 0.30, came from: 0.009 % at 0.36). At 0.36 that was about ten wrong
// photos per Indian woman guest in an event of 1,000 faces; at 0.48 it is about one in two events. Between 0.40 and
// 0.48 the photo waits for the studio ("please check") instead of being given to the guest. The price: a guest whose
// registration photo looks little like them at the event (0.34 to 0.40) is not found on the first look; the faces the
// studio says "yes" to teach the engine what that guest looks like at this event (see pickExamples), so Look again
// finds more of them without letting anyone else in.

import { z } from 'zod'
import { FACE_PEOPLE_MAX_FACES } from './facePeople'

/** At least this alike to a guest's registration photo: sure. */
export const FACE_AURA_SURE = 0.48
/** Less alike than sure but at least this: "please check". Less than this: not that guest. */
export const FACE_AURA_CHECK = 0.40
/** Another guest this nearly as alike makes it "please check". */
export const FACE_AURA_TIE = 0.05
/**
 * A face found by comparing with a guest's other photos at this event counts this much less than one found by their
 * registration photo: a base, plus a small step for how many faces it was compared with. The step is small because the
 * faces are all of one person, so they let in much the same strangers: measured, a stranger is only 1.1 times likelier
 * to look like one of 16 photos of a person than like one of 4. On the simulated events this step (instead of 0.03)
 * puts 2 to 3 more of a guest's photos in 100 straight into their photos and leaves fewer of them in "please check",
 * for up to 3 more wrong photos in an event of 60 guests, and a few more strangers in "please check".
 */
export const FACE_AURA_MORE_BASE = 0.02
export const FACE_AURA_MORE_STEP = 0.01
export const faceMoreTax = (count: number) => FACE_AURA_MORE_BASE + FACE_AURA_MORE_STEP * Math.log(Math.max(1, count))
/** A guest with several registration photos needs a little more too: each is one more chance for a stranger to look alike. */
export const FACE_AURA_SELFIE_STEP = 0.03
export const faceSelfieTax = (count: number) => FACE_AURA_SELFIE_STEP * Math.log(Math.max(1, count))
/**
 * A found face teaches the engine what the guest looks like at this event when it is at least this alike to their
 * registration photo: every face that is sure by the registration photo. Simulated events (public photos of 158 people
 * with 10 or more pictures each, 60 guests, about 6,700 faces, plus Indian strangers): with a registration photo that
 * looks a little less like the guest than usual, learning from every sure face finds 87 % of their photos sure instead
 * of 82 %, and with one that looks much less like them 71 % instead of 54 %, for about the same number of wrong photos.
 */
export const FACE_AURA_LEARN = 0.48
/** At most this many of a guest's found faces are compared with. */
export const FACE_AURA_MORE_MAX = 16
/**
 * A face narrower than this (pixels, in the photo) is never "sure". Measured with a clear registration photo against
 * faces shrunk to 56 px and to 80 px: strangers score the same (0.48 or more: 0.039 % and 0.042 % among Indian women,
 * 0.021 % and 0.022 % among men) and the same person only a little less (74 % and 79 % reach 0.48). Nothing smaller
 * than 56 px was measured.
 */
export const FACE_AURA_LOW_PX = 56
/**
 * A face narrower than this is a small one: only the largest few of them are read in a crowd (they take as long as
 * any), and none teaches the second look what a guest looks like (a face the studio said "yes" to does).
 */
export const FACE_AURA_SMALL_PX = 70

export const faceSimilarity = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

const best = (face: ArrayLike<number>, list: ArrayLike<number>[]) => {
  let top = -Infinity
  for (const r of list) top = Math.max(top, faceSimilarity(face, r))
  return top
}

export interface AuraFace {
  numbers: ArrayLike<number>
  /** Tiny or blurry: never sure. */
  low?: boolean
}
export interface AuraGuest {
  id: string
  /** One per registration photo; each is compared separately. */
  selfies: ArrayLike<number>[]
  /** Faces of this guest already found at this event (see pickExamples). Count a little less than a registration photo. */
  more?: ArrayLike<number>[]
}
export interface AuraAllocation {
  /** Index into the photo's faces. */
  face: number
  guest: string
  doubtful: boolean
  /** How alike the face is to the guest's registration photo(s) (less the tax for having several), whatever it was matched with. */
  own: number
  /** How alike it is to the guest (the better of the registration photos and, a little discounted, the found faces). */
  sim: number
}

/**
 * Which guest each face of ONE photo is. The most alike pairs are taken first, a face goes to one guest only, and a
 * guest is in a photo once. Faces that are nobody registered are not returned.
 */
export function allocateAura(faces: AuraFace[], guests: AuraGuest[]): AuraAllocation[] {
  const own = (f: AuraFace, g: AuraGuest) => best(f.numbers, g.selfies) - faceSelfieTax(g.selfies.length)
  const sims = faces.map((f) => guests.map((g) => Math.max(own(f, g), g.more?.length ? best(f.numbers, g.more) - faceMoreTax(g.more.length) : -Infinity)))
  const pairs: { face: number; guest: number; s: number }[] = []
  sims.forEach((row, face) => row.forEach((s, guest) => s >= FACE_AURA_CHECK && pairs.push({ face, guest, s })))
  const faceDone = new Set<number>()
  const guestDone = new Set<number>()
  const out: AuraAllocation[] = []
  for (const p of pairs.sort((a, b) => b.s - a.s)) {
    if (faceDone.has(p.face) || guestDone.has(p.guest)) continue
    faceDone.add(p.face)
    guestDone.add(p.guest)
    const other = Math.max(-Infinity, ...sims[p.face].filter((_, g) => g !== p.guest))
    const doubtful = p.s < FACE_AURA_SURE || Boolean(faces[p.face].low) || p.s - other < FACE_AURA_TIE
    out.push({ face: p.face, guest: guests[p.guest].id, doubtful, own: own(faces[p.face], guests[p.guest]), sim: p.s })
  }
  return out
}

/**
 * Which of a guest's found faces to compare with. The faces the studio said "yes" to come first, whatever they looked
 * like to the engine (the studio is sure of them); then the sure ones that are at least FACE_AURA_LEARN alike to the
 * registration photo, from the most to the least alike, spread evenly, so a few different looks of the guest are
 * covered rather than the same one many times. The studio's faces take at most half the room when there are others.
 */
export function pickExamples<T extends { own: number; confirmed?: boolean }>(found: T[], max = FACE_AURA_MORE_MAX): T[] {
  const spread = (list: T[], n: number): T[] => {
    if (n <= 0) return []
    if (list.length <= n) return list
    if (n === 1) return [list[0]]
    return Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))])
  }
  const byOwn = (a: T, b: T) => b.own - a.own
  const rest = found.filter((f) => !f.confirmed && f.own >= FACE_AURA_LEARN).sort(byOwn)
  const confirmed = spread(found.filter((f) => f.confirmed).sort(byOwn), max - Math.min(rest.length, Math.floor(max / 2)))
  return [...confirmed, ...spread(rest, max - confirmed.length)]
}

// ---------------------------------------------------------------- request

const share = z.number().min(-1).max(2)

/**
 * One photo as the Accurate engine saw it. `guests`: the guests it was compared with (those whose registration photo
 * could be read); `faces`: how many faces it held that were big enough to read; `matches`: the faces that are a guest's
 * (box = [x, y, width, height] as shares of the photo; aspect = width / height).
 */
export const faceAccurateSchema = z.object({
  photoId: z.string().uuid(),
  aspect: z.number().min(0.05).max(20),
  guests: z.array(z.string().uuid()).min(1).max(1000),
  faces: z.number().int().min(0).max(1000),
  matches: z
    .array(z.object({ guestId: z.string().uuid(), box: z.tuple([share, share, share, share]), similarity: z.number().min(-1).max(1), doubtful: z.boolean() }))
    .max(FACE_PEOPLE_MAX_FACES),
})
export type FaceAccurate = z.output<typeof faceAccurateSchema>

/**
 * `added`: photos newly given to a guest (or moved from "please check" to sure); `maybe`: photos newly waiting for the
 * studio (or moved from sure to "please check"); `dropped`: photos taken from a guest because the engine no longer
 * finds them in it (the studio's own "yes" and "not this person" are never changed).
 */
export interface FaceAccurateResult {
  ok: true
  added: number
  maybe: number
  dropped: number
}
