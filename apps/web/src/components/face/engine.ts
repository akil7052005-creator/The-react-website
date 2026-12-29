// Finds faces in the browser with @vladmandic/face-api (MIT), copied into /public/vendor/face-api with its
// models (about 14 MB, downloaded only when needed). No photo leaves for another service.
//
// The detector looks at its own small copy of whatever it is given, then reads each face it finds from the
// full picture handed to it. So the bigger that picture (the original), the more detail each face has.

import { lookFromRegions, lookRegions, type LookRect } from '@weddyzone/shared'
import { api } from '../../lib/api'
import { fileUrl } from '../../lib/env'
import { brightnessAndSharpness } from './selfie'

const BASE = '/vendor/face-api'
/** The largest picture faces are read from (originals are bigger; this holds nearly all their face detail). */
const MAX_EDGE = 3200
/** Used when the graphics card can't take the big one. */
const SAFE_EDGE = 1600
/** Faces smaller than this (pixels, in the picture read) are too small to tell apart. */
const MIN_FACE_PX = 36
/** A face smaller than this, or this blurry, is never "sure". */
const LOW_FACE_PX = 70
const LOW_SHARPNESS = 8
/** How sure the finder must be that it is a face (0.5 missed real faces in group photos). */
const MIN_CONFIDENCE = 0.4
/** A guest photo is unclear when a second face covers more than this share of the largest face's area. */
export const OTHER_FACE_MAX = 0.4

export interface Box {
  x: number
  y: number
  width: number
  height: number
}
export interface Detection {
  detection: { score: number; box: Box }
  landmarks: { positions: { x: number; y: number }[] }
  descriptor: Float32Array
}
type Net = { loadFromUri(uri: string): Promise<void> }
export interface FaceApi {
  nets: Record<'ssdMobilenetv1' | 'faceLandmark68Net' | 'faceRecognitionNet', Net>
  SsdMobilenetv1Options: new (o: { minConfidence: number; maxResults: number }) => object
  detectAllFaces(source: HTMLCanvasElement, options: object): { withFaceLandmarks(): PromiseLike<Omit<Detection, 'descriptor'>[]> & { withFaceDescriptors(): Promise<Detection[]> } }
}

let library: Promise<FaceApi> | null = null
const nets: Partial<Record<keyof FaceApi['nets'], Promise<void>>> = {}

async function load(names: (keyof FaceApi['nets'])[]) {
  library ??= (async () => {
    // A full URL: the file is served as it is, not built into the app.
    const url = new URL(`${BASE}/face-api.esm.js`, window.location.origin).href
    return (await import(/* @vite-ignore */ url)) as FaceApi
  })().catch((e: unknown) => {
    library = null
    throw e
  })
  const faceapi = await library
  await Promise.all(
    names.map(
      (n) =>
        (nets[n] ??= faceapi.nets[n].loadFromUri(`${BASE}/models`).catch((e: unknown) => {
          delete nets[n]
          throw e
        })),
    ),
  )
  return faceapi
}

/** Everything needed to recognise faces. */
export const loadFaceEngine = () => load(['ssdMobilenetv1', 'faceLandmark68Net', 'faceRecognitionNet'])
/** Only what is needed to check a guest's photo on their phone (about 7 MB). */
export const loadFaceFinder = () => load(['ssdMobilenetv1', 'faceLandmark68Net'])
export const finderOptions = (faceapi: FaceApi, maxResults: number) => new faceapi.SsdMobilenetv1Options({ minConfidence: MIN_CONFIDENCE, maxResults })

/** A picture as a canvas, upright and no larger than `maxEdge`. */
export async function toCanvas(source: Blob, maxEdge: number) {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) })
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

/** A signed-in image from the app. */
export async function fetchPicture(path: string) {
  const get = () => fetch(fileUrl(path)!, { credentials: 'include' })
  let res = await get()
  if (res.status === 401) {
    // The app's request helper renews the session; then try again.
    await api.get('/auth/me')
    res = await get()
  }
  if (!res.ok) throw new Error(`Could not load the photo (${res.status})`)
  return res.blob()
}

/** Brightness and sharpness of one face, measured on a small grey copy of it. */
export function faceQuality(canvas: HTMLCanvasElement, box: Box) {
  const w = 96
  const h = Math.max(8, Math.round((box.height / box.width) * w))
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h })
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const gray = new Uint8ClampedArray(w * h)
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  return brightnessAndSharpness(gray, w, h)
}

/** The colours of a part of the picture, read from a small copy of it. */
const LOOK_SIDE = 12
function pixelsOf(canvas: HTMLCanvasElement, r: LookRect | null) {
  if (!r) return null
  const c = Object.assign(document.createElement('canvas'), { width: LOOK_SIDE, height: LOOK_SIDE })
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, LOOK_SIDE, LOOK_SIDE)
  return ctx.getImageData(0, 0, LOOK_SIDE, LOOK_SIDE).data
}

/**
 * What the person beside this face wears: the colours of their hair above the face and of their clothes below
 * it (base64), or undefined when the picture ends too close to the face to see the clothes. Only colours are
 * kept, never pictures. Look again uses it where a face is too small or blurry to be told apart.
 */
export function faceLook(canvas: HTMLCanvasElement, box: Box): string | undefined {
  const { hair, torso } = lookRegions(box, canvas.width, canvas.height)
  const look = lookFromRegions(pixelsOf(canvas, hair), pixelsOf(canvas, torso))
  return look ? btoa(String.fromCharCode(...look)) : undefined
}

/** 128 floats (little-endian) as base64, as the server expects them. */
function encode(d: Float32Array) {
  const view = new DataView(new ArrayBuffer(d.length * 4))
  d.forEach((n, i) => view.setFloat32(i * 4, n, true))
  return btoa(String.fromCharCode(...new Uint8Array(view.buffer)))
}

async function detect(source: Blob, maxEdge: number, maxFaces: number) {
  const [faceapi, canvas] = await Promise.all([loadFaceEngine(), toCanvas(source, maxEdge)])
  const found = await faceapi.detectAllFaces(canvas, finderOptions(faceapi, maxFaces)).withFaceLandmarks().withFaceDescriptors()
  return { canvas, found }
}

export async function readFaces(source: Blob, maxFaces = 100) {
  // Some graphics cards can't take a large picture: read it smaller instead.
  const { canvas, found } = await detect(source, MAX_EDGE, maxFaces).catch(() => detect(source, SAFE_EDGE, maxFaces))
  const { width, height } = canvas
  const clamp = (n: number) => Math.min(2, Math.max(-1, n))
  // The surest first; a box whose centre is inside a surer one is the same face found twice.
  const kept: Detection[] = []
  for (const f of [...found].sort((a, b) => b.detection.score - a.detection.score)) {
    const { x, y, width: w, height: h } = f.detection.box
    const twice = kept.some(({ detection: { box: k } }) => x + w / 2 >= k.x && x + w / 2 <= k.x + k.width && y + h / 2 >= k.y && y + h / 2 <= k.y + k.height)
    if (!twice) kept.push(f)
  }
  return {
    aspect: width / height,
    faces: kept
      .filter((f) => Math.min(f.detection.box.width, f.detection.box.height) >= MIN_FACE_PX)
      .map(({ detection: { box }, descriptor }) => ({
        box: [clamp(box.x / width), clamp(box.y / height), clamp(box.width / width), clamp(box.height / height)] as [number, number, number, number],
        size: box.width * box.height,
        low: Math.min(box.width, box.height) < LOW_FACE_PX || faceQuality(canvas, box).sharpness < LOW_SHARPNESS,
        descriptor: encode(descriptor),
        look: faceLook(canvas, box),
      })),
  }
}

/** Only where the faces are and their 68 points, with the picture they were found on (no numbers read). */
export async function findFaces(source: Blob, maxFaces = 100) {
  const find = async (maxEdge: number) => {
    const [faceapi, canvas] = await Promise.all([loadFaceFinder(), toCanvas(source, maxEdge)])
    return { canvas, found: await faceapi.detectAllFaces(canvas, finderOptions(faceapi, maxFaces)).withFaceLandmarks() }
  }
  // Some graphics cards can't take a large picture: look at it smaller instead.
  return find(MAX_EDGE).catch(() => find(SAFE_EDGE))
}

type Seen = { detection: { score: number; box: Box }; landmarks: { positions: { x: number; y: number }[] }; descriptor?: Float32Array }

/** A face found on the half-size copy in the middle of the picture, put back where it is on the picture. */
export function fromHalf<F extends Seen>(face: F, width: number, height: number): F {
  const at = (x: number, y: number) => ({ x: (x - width / 4) * 2, y: (y - height / 4) * 2 })
  const { box, score } = face.detection
  return {
    detection: { score, box: { ...at(box.x, box.y), width: box.width * 2, height: box.height * 2 } },
    landmarks: { positions: face.landmarks.positions.map((p) => at(p.x, p.y)) },
    descriptor: face.descriptor,
  } as F
}

/** The surest of each face: a box whose centre is inside a surer one is the same face found twice. */
export function oneEach<F extends Seen>(faces: F[]): F[] {
  const kept: F[] = []
  for (const f of [...faces].sort((a, b) => b.detection.score - a.detection.score)) {
    const { x, y, width, height } = f.detection.box
    const twice = kept.some(({ detection: { box: k } }) => x + width / 2 >= k.x && x + width / 2 <= k.x + k.width && y + height / 2 >= k.y && y + height / 2 <= k.y + k.height)
    if (!twice) kept.push(f)
  }
  return kept
}

/**
 * The faces on a one-person photo. The finder misses a face that fills much of the picture (a selfie held
 * close), so when it sees no large face it looks again with plain space around the picture.
 */
async function aroundToo<F extends Seen>(canvas: HTMLCanvasElement, find: (picture: HTMLCanvasElement) => PromiseLike<F[]>): Promise<F[]> {
  const first = await find(canvas)
  const { width, height } = canvas
  if (first.some((f) => f.detection.score >= 0.5 && f.detection.box.height >= Math.min(width, height) / 3)) return first
  const spaced = Object.assign(document.createElement('canvas'), { width, height })
  const ctx = spaced.getContext('2d')!
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(canvas, width / 4, height / 4, width / 2, height / 2)
  return oneEach([...first, ...(await find(spaced)).map((f) => fromHalf(f, width, height))])
}

/** The faces on a one-person picture, with their 68 points (no numbers read). */
export async function selfieFacesOn(canvas: HTMLCanvasElement) {
  const faceapi = await loadFaceFinder()
  return aroundToo(canvas, (picture) => faceapi.detectAllFaces(picture, finderOptions(faceapi, 10)).withFaceLandmarks())
}

let warmed: Promise<void> | null = null
/**
 * Loads the photo checker and runs it once on an empty picture. A phone's first run takes seconds (the graphics
 * card is set up then) and the page answers nothing meanwhile, so the guest's page does it on the selfie screen, before
 * the first photo, not while they type and not when they tap Next. Once per page.
 */
export function warmUpFaceFinder() {
  warmed ??= loadFaceFinder()
    .then((faceapi) => faceapi.detectAllFaces(Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), finderOptions(faceapi, 1)).withFaceLandmarks())
    .then(() => undefined)
    .catch(() => {
      warmed = null
    })
  return warmed
}

/** The same for a photo file. */
export async function findSelfieFaces(photo: Blob, maxEdge = SAFE_EDGE) {
  const [, canvas] = await Promise.all([loadFaceFinder(), toCanvas(photo, maxEdge)])
  return { canvas, found: await selfieFacesOn(canvas) }
}

/** A guest photo's one clear face (the largest, when the others are far behind), or null. */
export async function readSelfie(path: string) {
  const [faceapi, canvas] = await Promise.all([loadFaceEngine(), toCanvas(await fetchPicture(path), SAFE_EDGE)])
  const found = await aroundToo(canvas, (picture) => faceapi.detectAllFaces(picture, finderOptions(faceapi, 10)).withFaceLandmarks().withFaceDescriptors())
  const area = ({ detection: { box } }: Detection) => box.width * box.height
  const [first, second] = found.filter(({ detection: { box } }) => Math.min(box.width, box.height) >= MIN_FACE_PX).sort((a, b) => area(b) - area(a))
  if (!first || (second && area(second) > area(first) * OTHER_FACE_MAX)) return null
  return encode(first.descriptor)
}
