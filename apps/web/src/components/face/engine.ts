// Finds faces in the browser with @vladmandic/face-api (MIT), copied into /public/vendor/face-api with its
// models (about 14 MB, downloaded only when the People page needs it). No photo leaves for another service.

import { api } from '../../lib/api'
import { fileUrl } from '../../lib/env'

const BASE = '/vendor/face-api'
/** Photos are read at this size at most. */
const MAX_EDGE = 1600
/** Faces smaller than this (pixels, at that size) are too small to tell apart. */
const MIN_FACE_PX = 36
/** How sure the finder must be that it is a face (0.5 missed real faces in group photos). */
const MIN_CONFIDENCE = 0.4

interface Detection {
  detection: { score: number; box: { x: number; y: number; width: number; height: number } }
  descriptor: Float32Array
}
interface FaceApi {
  nets: Record<'ssdMobilenetv1' | 'faceLandmark68Net' | 'faceRecognitionNet', { loadFromUri(uri: string): Promise<void> }>
  SsdMobilenetv1Options: new (o: { minConfidence: number; maxResults: number }) => object
  detectAllFaces(source: HTMLCanvasElement, options: object): { withFaceLandmarks(): { withFaceDescriptors(): Promise<Detection[]> } }
}

let loading: Promise<FaceApi> | null = null

export function loadFaceEngine() {
  loading ??= (async () => {
    // A full URL: the file is served as it is, not built into the app.
    const url = new URL(`${BASE}/face-api.esm.js`, window.location.origin).href
    const faceapi = (await import(/* @vite-ignore */ url)) as FaceApi
    await Promise.all([faceapi.nets.ssdMobilenetv1, faceapi.nets.faceLandmark68Net, faceapi.nets.faceRecognitionNet].map((n) => n.loadFromUri(`${BASE}/models`)))
    return faceapi
  })().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

/** A signed-in image as a canvas, upright and no larger than MAX_EDGE. */
async function loadImage(path: string) {
  const get = () => fetch(fileUrl(path)!, { credentials: 'include' })
  let res = await get()
  if (res.status === 401) {
    // The app's request helper renews the session; then try again.
    await api.get('/auth/me')
    res = await get()
  }
  if (!res.ok) throw new Error(`Could not load the photo (${res.status})`)
  const bitmap = await createImageBitmap(await res.blob(), { imageOrientation: 'from-image' })
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) })
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

/** 128 floats (little-endian) as base64, as the server expects them. */
function encode(d: Float32Array) {
  const view = new DataView(new ArrayBuffer(d.length * 4))
  d.forEach((n, i) => view.setFloat32(i * 4, n, true))
  return btoa(String.fromCharCode(...new Uint8Array(view.buffer)))
}

export async function findFaces(path: string, maxFaces = 100) {
  const [faceapi, canvas] = await Promise.all([loadFaceEngine(), loadImage(path)])
  const found = await faceapi
    .detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: MIN_CONFIDENCE, maxResults: maxFaces }))
    .withFaceLandmarks()
    .withFaceDescriptors()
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
        descriptor: encode(descriptor),
      })),
  }
}

/** A selfie's one clear face (the largest, when the others are far behind), or null. */
export async function readSelfie(path: string) {
  const { faces } = await findFaces(path, 10)
  const [first, second] = [...faces].sort((a, b) => b.size - a.size)
  if (!first || (second && second.size > first.size * 0.4)) return null
  return first.descriptor
}
