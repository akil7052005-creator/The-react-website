// Checks a guest's photo on their own phone before it is sent: one clear face, near enough, facing the
// camera, lit and sharp. 'refuse' = take it again; 'second' = usable, but ask for one more; 'good' = done.
// Glasses, masks and caps can't be detected: the page asks the guest to remove them.

import { faceQuality, finderOptions, loadFaceFinder, toCanvas, type Box } from './engine'

export type PhotoVerdict = 'good' | 'second' | 'refuse'

export interface CheckedFace {
  score: number
  box: Box
  /** The 68 face points (face-api order). */
  points: { x: number; y: number }[]
}

/** Give up on the face checker after this long (weak signal): the photo is then accepted on the basic checks. */
const WAIT_MS = 25_000

export function judgePhoto(faces: CheckedFace[], size: { width: number; height: number }, quality: (box: Box) => { brightness: number; sharpness: number }): PhotoVerdict {
  const found = faces.filter((f) => f.score >= 0.5).sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
  const [face, other] = found
  if (!face) return 'refuse'
  if (other && other.box.width * other.box.height > face.box.width * face.box.height * 0.25) return 'refuse'
  const near = face.box.height / Math.min(size.width, size.height)
  // Where the nose tip sits between the outer corners of the eyes: the middle when facing the camera.
  const [left, nose, right] = [36, 30, 45].map((i) => face.points[i]?.x ?? 0)
  const turned = right > left ? Math.abs((nose - left) / (right - left) - 0.5) : 0.5
  const { brightness, sharpness } = quality(face.box)
  if (near < 0.2 || turned > 0.3 || brightness < 50 || sharpness < 6) return 'refuse'
  if (near < 0.33 || turned > 0.16 || brightness < 80 || sharpness < 12 || face.score < 0.75) return 'second'
  return 'good'
}

async function judge(photo: Blob): Promise<PhotoVerdict> {
  const [faceapi, canvas] = await Promise.all([loadFaceFinder(), toCanvas(photo, 960)])
  const found = await faceapi.detectAllFaces(canvas, finderOptions(faceapi, 10)).withFaceLandmarks()
  return judgePhoto(
    found.map((f) => ({ score: f.detection.score, box: f.detection.box, points: f.landmarks.positions })),
    canvas,
    (box) => faceQuality(canvas, box),
  )
}

/** The verdict, or null when this phone couldn't run the check. */
export function checkPhoto(photo: Blob, waitMs = WAIT_MS): Promise<PhotoVerdict | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs)
    judge(photo).then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(null)),
    )
  })
}
