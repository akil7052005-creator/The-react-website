// Face Recognition's "Accurate engine" (beta): the studio's browser finds the faces with YuNet and reads each with two
// models, AuraFace and SFace (their numbers joined, 65 parts AuraFace and 35 SFace: see numbers.ts in the web app),
// compares them with the guests' registration photos right there, and sends only the photos that are a guest's. The
// faces of everyone else never leave the browser. Two faces are compared by the cosine similarity of their numbers
// (both of length 1): 1 = the same person, around 0 = strangers.
//
// The limits come from public test photos, and they matter most for the faces your guests really have. AuraFace was
// trained mostly on Western faces, so strangers look more alike to it among Indian faces. Measured on pairs of
// different people (FairFace: 698 Indian women, 702 Indian men, 1,400 White; clear, and shrunk to an 80 px face), the
// share of strangers that scored at least, with AuraFace alone:
//                        0.36      0.40      0.42      0.48
//   Indian women         1.06 %    0.35 %    0.21 %    0.042 %
//   Indian men           0.51 %    0.17 %    0.10 %    0.022 %
//   White                0.15 %    0.06 %    0.04 %    0.013 %
// (the public LFW set the first limits, 0.36 and 0.30, came from: 0.009 % at 0.36). At 0.36 that was about ten wrong
// photos per Indian woman guest in an event of 1,000 faces; at 0.48 it is about one in two events. So the lower limit
// is for "please check": the photo waits for the studio instead of being given to the guest. The price: a guest whose
// registration photo looks little like them at the event (under the lower limit) is not found on the first look; the
// faces the studio says "yes" to teach the engine what that guest looks like at this event (see pickExamples), so Look
// again finds more of them without letting anyone else in.
//
// Since a face near the limits is also read mirrored (see FACE_AURA_AGAIN_MIN), strangers score a little higher too:
// among 1,159 Indian faces, 0.018 % reached 0.48 instead of 0.010 %, and 0.17 % reached 0.40 instead of 0.10 %. So the
// limits against a registration photo are 0.50 and 0.42, where strangers are as many as 0.48 and 0.40 let in when every
// face was read once, and more of the same person is found (public test pairs: clear faces matched 80 % before, 83 %
// now; found at all 89 % before, 92 % now; turned faces found at all 59 % before, 65 % now). Comparing with a guest's
// found faces is as strict as before (there the limits are 0.02 higher and the extra tax 0.02 lower).
//
// With SFace joined in, the limits are 0.50 and 0.43, where no more Indian strangers pass than with AuraFace alone at
// 0.50 and 0.42 (among 1,159 Indian faces: 0.013 % reach 0.50, was 0.011 %; 0.09 % reach 0.43, was 0.10 % at 0.42), and
// the same person is found more often (public test pairs, matched: clear 83 -> 88 in 100, blurred 74 -> 81, turned
// 43 -> 51; found at all: 92 -> 94, 85 -> 89, 65 -> 74). On the simulated events, 1 to 9 more of a guest’s photos in 100
// are matched (the more the poorer the registration photo), with fewer wrong ones among them.

import { z } from 'zod'
import { FACE_PEOPLE_MAX_FACES } from './facePeople'

/** At least this alike to a guest's registration photo: sure. */
export const FACE_AURA_SURE = 0.5
/** Less alike than sure but at least this: "please check". Less than this: not that guest. */
export const FACE_AURA_CHECK = 0.43
/** Another guest this nearly as alike makes it "please check". */
export const FACE_AURA_TIE = 0.05
/**
 * A face found by comparing with a guest's other photos at this event counts a little less the more faces it was
 * compared with. The step is small because the faces are all of one person, so they let in much the same strangers:
 * measured, a stranger is only 1.1 times likelier to look like one of 16 photos of a person than like one of 4. On the simulated events this step (instead of 0.03)
 * puts 2 to 3 more of a guest's photos in 100 straight into their photos and leaves fewer of them in "please check",
 * for up to 3 more wrong photos in an event of 60 guests, and a few more strangers in "please check".
 */
export const FACE_AURA_MORE_STEP = 0.01
export const faceMoreTax = (count: number) => FACE_AURA_MORE_STEP * Math.log(Math.max(1, count))
/** Two registration photos less alike than this are not taken to be one person: only the first counts. */
export const FACE_AURA_SELFIES_SAME = 0.35
/** How much of the plain average's lift is kept when registration photos are averaged (see faceReference). */
export const FACE_AURA_SELFIES_LIFT = 0.75
/**
 * A found face teaches the engine what the guest looks like at this event when it is at least this alike to their
 * registration photo: every face that is sure by the registration photo, and those just under, in "please check" (not
 * ones that are nearly as alike to another guest). Simulated events (public photos of 158 people with 10 or more
 * pictures each, 60 guests, about 6,700 faces, plus Indian strangers), with the two models: with a registration photo
 * that looks much less like the guest than usual, learning from 0.48 instead of 0.50 matches 88 % of their photos
 * instead of 84 %, for about the same number of wrong ones. Lower than 0.48 made single guests collect strangers.
 */
export const FACE_AURA_LEARN = 0.48
/** At most this many of a guest's found faces are compared with. */
export const FACE_AURA_MORE_MAX = 16
/**
 * "Not this person" teaches the engine too: a face the studio took from a guest is kept as a face that is NOT them, and a
 * later look refuses a face for that guest when it is at least FACE_AURA_NOT alike to one of those AND at least
 * FACE_AURA_NOT_MARGIN more alike to it than to the guest's registration photo. That is what a look-alike relative does:
 * one of them removed by hand, the rest of their photos stay out. Simulated events (public photos of 158 people with 10
 * or more pictures each, 60 guests, about 6,700 faces, plus Indian strangers, the Williams sisters among them; the studio
 * says "not this person" to a fifth to a half of the wrong photos it sees; one model, not the two joined): wrong photos
 * in the guests' circles per event 9.8 -> 1.5 (a fifth rejected) and 9.4 -> 0.1 (half rejected), "please check" junk
 * 5.1 -> 1.5 and 4.4 -> 0.5, for 0.0 to 0.5 fewer of a guest's own photos in 100 matched (up to 0.9 when the studio had
 * already rejected every wrong photo, where it can only cost). A looser limit (0.55) kept wrong ones out slightly better
 * and lost twice as many of the guest's own photos; a stricter one (0.70) let the look-alikes back in.
 */
export const FACE_AURA_NOT = 0.6
export const FACE_AURA_NOT_MARGIN = 0.1
/** At most this many of a guest's rejected faces are compared with. */
export const FACE_AURA_NOT_MAX = 24
/**
 * A face narrower than this (pixels, in the photo) is never "sure". Measured with a clear registration photo against
 * faces shrunk to 32, 40 and 56 px: strangers score no higher on a smaller face (0.48 or more among Indian women:
 * 0.016 %, 0.023 % and 0.045 %), but the same person less often too (36 %, 57 % and 75 % reach 0.48; 64 %, 81 % and
 * 91 % reach 0.40). Real crowd faces are blurrier than shrunk test pictures, so the smallest ones read (40 to 47 px)
 * still wait for the studio.
 */
export const FACE_AURA_LOW_PX = 48
/**
 * A face narrower than this is a small one: only the largest few of them are read in a crowd (they take as long as
 * any), and none teaches the second look what a guest looks like (a face the studio said "yes" to does).
 */
export const FACE_AURA_SMALL_PX = 70

/**
 * A face whose first reading is at least AGAIN_MIN and under AGAIN_MAX alike to some guest's registration photo is read
 * a second time, mirrored, and the two readings are added (the large face systems do this): near the limits is where
 * that changes the answer. A guest's registration photo is always read both ways. Reading only these faces twice found
 * the same as reading every face twice. With 5 guests about 3 strangers' faces in 100 fall in this range, with 60
 * guests about 30. What it does to the limits is told at the top of this file.
 */
export const FACE_AURA_AGAIN_MIN = 0.32
export const FACE_AURA_AGAIN_MAX = 0.55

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

/** The registration photos that count: those that look like the same person as the first. */
const counted = (selfies: ArrayLike<number>[]) => selfies.filter((s, i) => i === 0 || faceSimilarity(s, selfies[0]) >= FACE_AURA_SELFIES_SAME)

const references = new WeakMap<ArrayLike<number>[], ArrayLike<number>>()

/**
 * What a face is compared with for a guest's registration photo(s). With two, their average: it is less like any one
 * picture's light and pose than either photo, so it finds the guest more often. The plain average (scaled back to
 * length 1) lifts strangers too, so three quarters of that lift is kept. Measured with two different photos of each of
 * 100 Indian people (small pictures): surely found 78 in 100 (61 with one photo, 71 with the better of two less a
 * penalty, which is what was done before), with no more strangers. Two nearly identical photos help a little, where
 * the old way lost a little. A second photo that does not look like the same person is left out.
 */
export function faceReference(selfies: ArrayLike<number>[]): ArrayLike<number> {
  const kept = references.get(selfies)
  if (kept) return kept
  const list = counted(selfies)
  let reference = list[0]
  if (list.length > 1) {
    const mean = Array.from({ length: list[0].length }, (_, i) => list.reduce((sum, r) => sum + r[i], 0) / list.length)
    const length = Math.hypot(...mean) || 1
    reference = mean.map((n) => n / length ** FACE_AURA_SELFIES_LIFT)
  }
  references.set(selfies, reference)
  return reference
}

export interface AuraFace {
  numbers: ArrayLike<number>
  /** Tiny or blurry: never sure. */
  low?: boolean
  /** Small: its numbers are too rough to teach from, or to name a group of faces by. */
  small?: boolean
}
export interface AuraGuest {
  id: string
  /** One per registration photo (see faceReference). */
  selfies: ArrayLike<number>[]
  /** Faces of this guest already found at this event (see pickExamples). Count a little less than a registration photo. */
  more?: ArrayLike<number>[]
  /** Faces the studio said are NOT this guest (see FACE_AURA_NOT). */
  not?: ArrayLike<number>[]
}
export interface AuraAllocation {
  /** Index into the photo's faces. */
  face: number
  guest: string
  doubtful: boolean
  /** Another guest is nearly as alike: such a face teaches nothing. */
  tie?: boolean
  /** How alike the face is to the guest's registration photo(s), whatever it was matched with. */
  own: number
  /** How alike it is to the guest (the best of the registration photos and, a little discounted, the found faces). */
  sim: number
}

const templates = new WeakMap<AuraGuest, { more: ArrayLike<number>[]; numbers: number[] | null }>()

/**
 * The guest's registration photo(s) and found faces added into one reference (the large face systems call it a
 * template): it evens out the pose and light of any one picture, so it finds some faces none of them finds alone. It is
 * used as well as each of them, never instead. Only found faces that are themselves like the registration photo are
 * added: one the studio said "yes" to that looks quite unlike it would pull the reference somewhere neither is. Null
 * when there is none to add. Simulated events (60 guests): 1 to 2 more of a guest's photos in 100 matched, the same
 * number of wrong ones among them, and 3 to 6 more strangers per event in "please check".
 */
function template(g: AuraGuest, more: ArrayLike<number>[]) {
  const kept = templates.get(g)
  if (kept?.more === more) return kept.numbers
  const reference = faceReference(g.selfies)
  const like = more.filter((r) => faceSimilarity(r, reference) >= FACE_AURA_LEARN)
  let numbers: number[] | null = null
  if (like.length) {
    const sum = Array.from({ length: like[0].length }, () => 0)
    for (const list of [counted(g.selfies), like]) for (const r of list) for (let i = 0; i < sum.length; i++) sum[i] += r[i]
    const length = Math.hypot(...sum) || 1
    numbers = sum.map((n) => n / length)
  }
  templates.set(g, { more, numbers })
  return numbers
}

/** How alike a face is to what the guest's found faces say they look like here: each of them, and all of them as one. */
function found(face: ArrayLike<number>, g: AuraGuest) {
  if (!g.more?.length) return -Infinity
  const one = best(face, g.more) - faceMoreTax(g.more.length)
  const all = template(g, g.more)
  return all ? Math.max(one, faceSimilarity(face, all)) : one
}

/** How alike a face is to a guest's registration photo(s). */
export const ownSimilarity = (f: AuraFace, g: AuraGuest) => faceSimilarity(f.numbers, faceReference(g.selfies))

/** True when the studio has said a face like this one is not this guest (see FACE_AURA_NOT): the face is never given to them. */
export function refusedFor(f: AuraFace, g: AuraGuest) {
  if (!g.not?.length) return false
  const bad = best(f.numbers, g.not)
  return bad >= FACE_AURA_NOT && bad >= ownSimilarity(f, g) + FACE_AURA_NOT_MARGIN
}

/**
 * Which guest each face of ONE photo is. The most alike pairs are taken first, a face goes to one guest only, and a
 * guest is in a photo once. Faces that are nobody registered are not returned.
 */
export function allocateAura(faces: AuraFace[], guests: AuraGuest[]): AuraAllocation[] {
  const sims = faces.map((f) => guests.map((g) => (refusedFor(f, g) ? -Infinity : Math.max(ownSimilarity(f, g), found(f.numbers, g)))))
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
    const tie = p.s - other < FACE_AURA_TIE
    const doubtful = p.s < FACE_AURA_SURE || Boolean(faces[p.face].low) || tie
    out.push({ face: p.face, guest: guests[p.guest].id, doubtful, ...(tie && { tie }), own: ownSimilarity(faces[p.face], guests[p.guest]), sim: p.s })
  }
  return out
}

/**
 * Which of a guest's found faces to compare with. The faces the studio said "yes" to come first, whatever they looked
 * like to the engine (the studio is sure of them); then the found ones that are at least FACE_AURA_LEARN alike to the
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
