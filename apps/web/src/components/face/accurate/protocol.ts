// What the page and the Accurate engine's workers say to each other.

import { FACE_AURA_SMALL_PX } from '@weddyzone/shared'

/** Where on a picture to look, how small a face may be, and how many faces to read at most. */
export interface DetectOptions {
  /** The longest side (pixels) of the picture faces are read from; a larger picture is made smaller. */
  edge: number
  /** A face narrower than this (pixels, on that picture) is not read: too small to tell apart. */
  floor: number
  /** At most this many faces (the largest first). */
  maxFaces: number
  /** A crowd holds many faces narrower than `px`, and each takes as long to read as any: only the largest `max` of them are read. */
  small?: { px: number; max: number }
}

/**
 * A group photo: the faces in a crowd matter, down to small ones. On 10 crowd photos YuNet found about 710 faces; at
 * 3200 px with faces from 48 px, 15 small ones and 40 in all, 179 of them were read, and with these numbers 483 (each
 * takes about a quarter of a second, so a crowd photo takes about 2.7 times as long to read).
 */
export const PHOTO_OPTIONS: DetectOptions = { edge: 4800, floor: 40, maxFaces: 80, small: { px: FACE_AURA_SMALL_PX, max: 60 } }
/** A guest's own photo: one big face. */
export const SELFIE_OPTIONS: DetectOptions = { edge: 1600, floor: 36, maxFaces: 10 }
/** Used when the first try fails (a graphics card or memory that can't take the big picture): smaller, then smaller again. */
export const MIDDLE_EDGE = 3200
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

export type AccurateMessage =
  | { op: 'load' }
  | { op: 'detect'; picture: Blob; options: DetectOptions }
  | { op: 'embed'; input: Float32Array; mirror?: boolean }
  /** Which faces of rows `from` to `to` are alike: see facePairs. */
  | { op: 'pairs'; all: Float32Array; size: number; from: number; to: number; min: number }
export type AccurateRequest = { id: number } & AccurateMessage
export type AccurateResponse = { id: number } & ({ ok: true; detected?: Detected; numbers?: Float32Array; pairs?: number[] } | { ok: false; error: string })
