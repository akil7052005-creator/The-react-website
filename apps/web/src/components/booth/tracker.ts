// Follows faces on the booth's camera with Google's MediaPipe Face Landmarker (Apache 2.0), copied into
// /public/vendor/mediapipe (about 18 MB, fetched once). It runs on the device: no picture leaves for it.

import type { Point } from './place'

const BASE = '/vendor/mediapipe'
const MAX_FACES = 4

export interface Tracker {
  /** The mesh points of each face in the frame (0..1 of the picture). `at`: a time in ms, always rising. */
  detectForVideo(video: HTMLVideoElement, at: number): { faceLandmarks: Point[][] }
}
interface Vision {
  FilesetResolver: { forVisionTasks(path: string): Promise<unknown> }
  FaceLandmarker: { createFromOptions(files: unknown, options: object): Promise<Tracker> }
}

let tracker: Promise<Tracker> | null = null
const full = (path: string) => new URL(`${BASE}${path}`, window.location.origin).href

export function loadTracker(): Promise<Tracker> {
  tracker ??= (async () => {
    // A full address: the file is served as it is, not built into the app.
    const vision = (await import(/* @vite-ignore */ full('/vision_bundle.mjs'))) as Vision
    const files = await vision.FilesetResolver.forVisionTasks(full('/wasm'))
    const make = (delegate: 'GPU' | 'CPU') => vision.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: full('/face_landmarker.task'), delegate }, runningMode: 'VIDEO', numFaces: MAX_FACES })
    // A device without a usable graphics chip follows faces on the processor.
    return make('GPU').catch(() => make('CPU'))
  })().catch((e: unknown) => {
    tracker = null
    throw e
  })
  return tracker
}
