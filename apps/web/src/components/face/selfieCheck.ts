// Checks a guest's photo on their own phone before it is sent: one clear face, near enough, facing the
// camera, lit and sharp. 'refuse' = take it again; 'second' = usable, but ask for one more; 'good' = done.
// People further back are fine: the photo is cut down to the guest's face (cropToFace).
// Glasses, masks and caps can't be detected: the page asks the guest to remove them.

import { faceQuality, findSelfieFaces, OTHER_FACE_MAX, selfieFacesOn, type Box } from './engine'

export type PhotoVerdict = 'good' | 'second' | 'refuse'
export type PhotoProblem = 'no_face' | 'two_faces' | 'far' | 'turned' | 'dark' | 'blurry'

export interface PhotoCheck {
  verdict: PhotoVerdict
  /** Why it was refused. */
  problem?: PhotoProblem
  /** Usable, but this keeps it from being perfect. */
  weak?: PhotoProblem
  /** Others are in the picture, behind the guest: cut it down to this face (shares of the picture). */
  crop?: Box
  /** Another face is large enough that the studio couldn't use the picture as it is. */
  crowded?: true
}

/** Another face this large compared with the nearest one: it can't be told who the guest is. */
const TWO_PEOPLE = 0.6

export interface CheckedFace {
  score: number
  box: Box
  /** The 68 face points (face-api order). */
  points: { x: number; y: number }[]
}

/** Give up on the face checker after this long (weak signal): the photo is then accepted on the basic checks. */
const WAIT_MS = 25_000

export function judgePhoto(faces: CheckedFace[], size: { width: number; height: number }, quality: (box: Box) => { brightness: number; sharpness: number }): PhotoCheck {
  const area = (f: CheckedFace) => f.box.width * f.box.height
  const [face, other] = faces.filter((f) => f.score >= 0.5).sort((a, b) => area(b) - area(a))
  if (!face) return { verdict: 'refuse', problem: 'no_face' }
  const share = other ? area(other) / area(face) : 0
  if (share > TWO_PEOPLE) return { verdict: 'refuse', problem: 'two_faces' }
  const { x, y, width, height } = face.box
  // Cut before the others would count as a second person (a little early, to be safe).
  const crop = share > OTHER_FACE_MAX / 2 ? { x: x / size.width, y: y / size.height, width: width / size.width, height: height / size.height } : undefined
  const near = height / Math.min(size.width, size.height)
  // Where the nose tip sits between the outer corners of the eyes: the middle when facing the camera.
  const [left, nose, right] = [36, 30, 45].map((i) => face.points[i]?.x ?? 0)
  const turned = right > left ? Math.abs((nose - left) / (right - left) - 0.5) : 0.5
  const { brightness, sharpness } = quality(face.box)
  const others = { crop, ...(share > OTHER_FACE_MAX ? { crowded: true as const } : {}) }
  const problem: PhotoProblem | undefined = near < 0.2 ? 'far' : turned > 0.3 ? 'turned' : brightness < 50 ? 'dark' : sharpness < 6 ? 'blurry' : undefined
  if (problem) return { verdict: 'refuse', problem, ...others }
  const weak: PhotoProblem | undefined = near < 0.33 ? 'far' : turned > 0.16 ? 'turned' : brightness < 80 ? 'dark' : sharpness < 12 || face.score < 0.75 ? 'blurry' : undefined
  return weak ? { verdict: 'second', weak, ...others } : { verdict: 'good', ...others }
}

/** What the one face on the guest's screen shows (FaceGuide): how well their own face is placed. */
export interface Placing {
  level: 'wrong' | 'ok' | 'perfect'
  say: string
}

/** What to do about it, said while the camera is open. */
const MOVE: Record<PhotoProblem, string> = {
  no_face: 'Put your face inside the oval',
  two_faces: 'Only your face, please',
  far: 'Come a little closer',
  turned: 'Look straight at the camera',
  dark: 'More light on your face',
  blurry: 'Hold still',
}

/** The live camera: the same checks as the photo's, plus where the face sits in the picture. */
export function placing(faces: CheckedFace[], size: { width: number; height: number }, quality: (box: Box) => { brightness: number; sharpness: number }): Placing {
  const check = judgePhoto(faces, size, quality)
  if (check.verdict === 'refuse') return { level: 'wrong', say: MOVE[check.problem!] }
  const { x, y, width, height } = faces.filter((f) => f.score >= 0.5).sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0].box
  if (Math.abs((x + width / 2) / size.width - 0.5) > 0.2 || Math.abs((y + height / 2) / size.height - 0.45) > 0.2) return { level: 'wrong', say: 'Move your face into the oval' }
  if (height / Math.min(size.width, size.height) > 0.95) return { level: 'ok', say: 'Move back a little' }
  if (check.weak) return { level: 'ok', say: MOVE[check.weak] }
  return { level: 'perfect', say: 'Perfect! Take the photo' }
}

type Found = Awaited<ReturnType<typeof selfieFacesOn>>[number]
const checked = (f: Found): CheckedFace => ({ score: f.detection.score, box: f.detection.box, points: f.landmarks.positions })
/** A close face's box can reach past the edges: light and sharpness are measured inside the picture. */
const qualityOn =
  (canvas: HTMLCanvasElement) =>
  ({ x, y, width, height }: Box) => {
    const left = Math.max(0, x)
    const top = Math.max(0, y)
    return faceQuality(canvas, { x: left, y: top, width: Math.min(canvas.width, x + width) - left, height: Math.min(canvas.height, y + height) - top })
  }

/** One picture from the live camera. Rejects when this phone can't run the check. */
export async function checkFrame(video: HTMLVideoElement): Promise<Placing> {
  const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) })
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
  const found = await selfieFacesOn(canvas)
  return placing(found.map(checked), canvas, qualityOn(canvas))
}

async function judge(photo: Blob): Promise<PhotoCheck> {
  const { canvas, found } = await findSelfieFaces(photo, 960)
  return judgePhoto(found.map(checked), canvas, qualityOn(canvas))
}

/** The result, or null when this phone couldn't run the check. */
export function checkPhoto(photo: Blob, waitMs = WAIT_MS): Promise<PhotoCheck | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs)
    judge(photo).then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(null)),
    )
  })
}
