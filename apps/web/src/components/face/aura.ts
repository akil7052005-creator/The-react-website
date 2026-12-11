// AuraFace (Apache-2.0): a second, stronger opinion on faces that the first matching only calls "please
// check". It runs in the studio's browser from the files in /public/vendor/auraface (about 80 MB, fetched
// only when there is something to double-check). Nothing it reads is stored or sent anywhere.
// Several faces are read at once, each by its own worker (aura.worker.ts).

import { isMobileDevice } from '../selection/upload/copyPool'
import type { AuraRequest, AuraResponse } from './aura.worker'
import { AURA_SIDE as SIDE, openAuraModel } from './auraModel'

/** Cosine similarity from which two faces are one person: no more strangers get through than at 0.48 today (public test faces). */
export const AURA_SURE = 0.359
/** Against a face already found in the event's photos rather than the guest's own photo, a little more is asked. */
export const AURA_SURE_FOUND = 0.4
/** A sure photo stays sure from this similarity to the guest's own photo (stops 9 in 10 strangers, public test faces). */
export const AURA_KEEP = 0.3

type Point = { x: number; y: number }

/** Where the eyes, the nose tip and the mouth corners belong in the 112x112 picture the model reads. */
const TEMPLATE = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
]

const mean = (list: number[][]) => [list.reduce((t, p) => t + p[0], 0) / list.length, list.reduce((t, p) => t + p[1], 0) / list.length]

/** From the 68 landmarks: the turn, size and shift that bring a face's five points to their places (setTransform order). */
export function alignment(points: Point[]): [number, number, number, number, number, number] {
  const centre = (from: Point[]) => mean(from.map((p) => [p.x, p.y]))
  const source = [centre(points.slice(36, 42)), centre(points.slice(42, 48)), centre([points[30]]), centre([points[48]]), centre([points[54]])]
  const ms = mean(source)
  const md = mean(TEMPLATE)
  let dot = 0
  let cross = 0
  let size = 0
  source.forEach((p, i) => {
    const sx = p[0] - ms[0]
    const sy = p[1] - ms[1]
    const dx = TEMPLATE[i][0] - md[0]
    const dy = TEMPLATE[i][1] - md[1]
    dot += sx * dx + sy * dy
    cross += sx * dy - sy * dx
    size += sx * sx + sy * sy
  })
  const a = dot / size
  const b = cross / size
  return [a, b, -b, a, md[0] - (a * ms[0] - b * ms[1]), md[1] - (b * ms[0] + a * ms[1])]
}

/** How alike two faces' numbers are (both of length 1): 1 = the same. */
export const similarity = (a: Float32Array, b: Float32Array) => a.reduce((t, v, i) => t + v * b[i], 0)

type Read = (input: Float32Array) => Promise<Float32Array>

/**
 * How many faces are read at once. Each worker holds its own copy of the model (about 350 MB), so a phone or
 * a small computer gets fewer.
 */
export function auraWorkerCount(
  mobile = isMobileDevice(),
  cores = navigator.hardwareConcurrency || 2,
  memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4,
) {
  if (mobile) return 1
  if (cores >= 8 && memory >= 8) return 3
  return cores >= 4 && memory >= 4 ? 2 : 1
}

/** Hands each face to a reader that is free; the others wait for their turn. */
export function takeTurns(readers: Read[]): Read {
  const free = [...readers]
  const waiting: ((reader: Read) => void)[] = []
  return async (input) => {
    const reader = free.pop() ?? (await new Promise<Read>((r) => waiting.push(r)))
    try {
      return await reader(input)
    } finally {
      const next = waiting.shift()
      if (next) next(reader)
      else free.push(reader)
    }
  }
}

/** One message to a worker and its answer (a worker is only asked one thing at a time). */
function ask(worker: Worker, input?: Float32Array) {
  return new Promise<Float32Array | undefined>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<AuraResponse>) => ('error' in e.data ? reject(new Error(e.data.error)) : resolve(e.data.numbers))
    worker.onerror = (e) => reject(new Error(e.message || 'The second face check stopped'))
    worker.postMessage({ input } satisfies AuraRequest)
  })
}

/** The workers that could load the model. The first loads alone, so the model is downloaded once. */
async function startWorkers() {
  if (typeof Worker === 'undefined') return []
  const start = async () => {
    const worker = new Worker(new URL('./aura.worker.ts', import.meta.url), { type: 'module' })
    try {
      await ask(worker)
      return worker
    } catch {
      worker.terminate()
      return null
    }
  }
  const first = await start()
  if (!first) return []
  const rest = await Promise.all(Array.from({ length: auraWorkerCount() - 1 }, start))
  return [first, ...rest.filter((w) => w !== null)]
}

async function openPool() {
  const workers = await startWorkers()
  // A browser that can't start a worker reads on the page, one face at a time.
  const readers: Read[] = workers.length ? workers.map((w) => async (input: Float32Array) => (await ask(w, input))!) : [await openAuraModel()]
  return { size: readers.length, read: takeTurns(readers), stop: () => workers.forEach((w) => w.terminate()) }
}

let pool: ReturnType<typeof openPool> | null = null
let users = 0

const getPool = () =>
  (pool ??= openPool().catch((e: unknown) => {
    pool = null
    throw e
  }))

/** Gets the second model ready and returns how many faces it reads at once. Call closeAura() when done. */
export async function loadAura() {
  users++
  try {
    return (await getPool()).size
  } catch (e) {
    users--
    throw e
  }
}

/** Ends one use of the model: when nobody needs it, the workers are stopped and their memory is freed. */
export function closeAura() {
  if (users === 0 || --users > 0) return
  const old = pool
  pool = null
  void old?.then((p) => p.stop())
}

/** AuraFace's 512 numbers (length 1) for the face with these landmarks on this picture. */
export async function auraNumbers(canvas: HTMLCanvasElement, points: Point[]) {
  const face = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE })
  const ctx = face.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(...alignment(points))
  ctx.drawImage(canvas, 0, 0)
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE)
  const input = new Float32Array(3 * SIDE * SIDE)
  for (let i = 0; i < SIDE * SIDE; i++) for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = (data[i * 4 + c] - 127.5) / 127.5
  const { read } = await getPool()
  const numbers = await read(input)
  const length = Math.hypot(...numbers) || 1
  return Float32Array.from(numbers, (n) => n / length)
}
