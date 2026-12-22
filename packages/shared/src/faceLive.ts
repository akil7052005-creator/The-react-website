// Face Recognition's live gallery: while an event is on, a guest's private page (/p/<token>) can already show the
// photos found for them, before the studio has gone through "please check" and sent the link. Nobody looks at
// those photos first, so only the safest ones are shown: a photo that is sure by the usual limit is not enough.
// What is shown is a photo that is at least this much beyond it, or one the studio itself said yes to or added.
// The usual limits come from measured wrong-photo rates (see faceAccurate.ts); the margins below are a safety
// step on top of them, not measured at a real event, so they are one place to tune. Everything else waits in
// "please check" for the studio, and once the studio has reviewed a guest the gallery shows what it always did.

import { FACE_AURA_SURE } from './faceAccurate'
import { FACE_SURE_DISTANCE } from './facePeople'

/** Accurate engine: a live photo is at least this alike to the guest (FACE_AURA_SURE is 0.50). */
export const FACE_LIVE_AURA_MIN = Math.round((FACE_AURA_SURE + 0.06) * 100) / 100
/** Standard engine: a live photo is no further than this from the guest (FACE_SURE_DISTANCE is 0.48). */
export const FACE_LIVE_DISTANCE_MAX = Math.round((FACE_SURE_DISTANCE - 0.08) * 100) / 100

export interface LiveMatch {
  /** ai | manual */
  source: string
  /** face | aura | checked | veto | look */
  basis: string
  confirmed: boolean
  doubtful: boolean
  removed: boolean
  similarity: number | null
  distance: number | null
}

/** Whether a found photo may show in a guest's live gallery before the studio has reviewed that guest. */
export function faceLiveShows(m: LiveMatch): boolean {
  if (m.removed || m.doubtful) return false
  // The studio's own word: a "Yes", or a photo it added by hand.
  if (m.confirmed || m.source === 'manual') return true
  // Found only by what the guest wears: never without a person looking.
  if (m.basis === 'aura') return m.similarity !== null && m.similarity >= FACE_LIVE_AURA_MIN
  if (m.basis === 'face' || m.basis === 'checked') return m.distance !== null && m.distance <= FACE_LIVE_DISTANCE_MAX
  return false
}
