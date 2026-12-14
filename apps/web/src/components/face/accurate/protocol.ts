// What the page and the Accurate engine's workers say to each other.

import { FACE_AURA_LOW_PX } from '@weddyzone/shared'

/** Where on a picture to look, how small a face may be, and how many faces to read at most. */
export interface DetectOptions {
  /** The longest side (pixels) of the picture faces are read from; a larger picture is made smaller. */
  edge: number
  /** A face narrower than this (pixels, on that picture) is not read: too small to tell apart. */
  floor: number
  /** At most this many faces (the largest first). */
  maxFaces: number
  /** Faces narrower than `px` can only ever be "please check", so only the largest `max` of them are read (they take as long to read as any). */
  small?: { px: number; max: number }
}

/** A group photo: the faces in a crowd matter, down to small ones. */
export const PHOTO_OPTIONS: DetectOptions = { edge: 3200, floor: 48, maxFaces: 40, small: { px: FACE_AURA_LOW_PX, max: 15 } }
/** A guest's own photo: one big face. */
export const SELFIE_OPTIONS: DetectOptions = { edge: 1600, floor: 36, maxFaces: 10 }
/** Used when the first try fails (a graphics card or memory that can't take the big picture). */
export const SAFE_EDGE = 1600

export interface DetectedFace {
  /** [x, y, width, height] as shares of the picture. */
  box: [number, number, number, number]
  /** The face's narrower side in pixels on the picture read. */
  px: number
  score: number
  /** The aligned 112 × 112 picture of the face, ready for AuraFace (3 × 112 × 112, from -1 to 1). */
  input: Float32Array
}
export interface Detected {
  /** Width over height of the picture. */
  aspect: number
  faces: DetectedFace[]
}

export type AccurateMessage = { op: 'load' } | { op: 'detect'; picture: Blob; options: DetectOptions } | { op: 'embed'; input: Float32Array }
export type AccurateRequest = { id: number } & AccurateMessage
export type AccurateResponse = { id: number } & ({ ok: true; detected?: Detected; numbers?: Float32Array } | { ok: false; error: string })
