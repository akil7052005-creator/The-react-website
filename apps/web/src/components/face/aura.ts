// AuraFace (Apache-2.0): a second, stronger opinion on faces that the first matching only calls "please
// check". It runs in the studio's browser from the files in /public/vendor/auraface (about 80 MB, fetched
// only when there is something to double-check). Nothing it reads is stored or sent anywhere.
// Several faces are read at once, each by its own worker (aura.worker.ts).

import { isMobileDevice } from '../selection/upload/copyPool'
import type { AuraRequest, AuraResponse } from './aura.worker'
import { alignFive, type Affine, type Point } from './alignment'
import { AURA_SIDE as SIDE, openAuraModel } from './auraModel'

/** Cosine similarity from which two faces are one person: no more strangers get through than at 0.48 today (public test faces). */
export const AURA_SURE = 0.359
/** Against a face already found in the event's photos rather than the guest's own photo, a little more is asked. */
export const AURA_SURE_FOUND = 0.4
/** A sure photo stays sure from this similarity to the guest's own photo (stops 9 in 10 strangers, public test faces). */
export const AURA_KEEP = 0.3

/** From the 68 landmarks: the turn, size and shift that bring a face's five points to their places (setTransform order). */
export function alignment(points: Point[]): Affine {
  const centre = (from: Point[]) => {
    const n = from.length
    return { x: from.reduce((t, p) => t + p.x, 0) / n, y: from.reduce((t, p) => t + p.y, 0) / n }
  }
  return alignFive([centre(points.slice(36, 42)), centre(points.slice(42, 48)), points[30], points[48], points[54]])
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

/**
 * The Accurate engine's workers: like auraWorkerCount, but a computer with the cores and memory for it gets a fourth
 * (measured on 10 group photos on a 4-core laptop: 3 workers 324 ms per face, 4 workers 268, 6 workers 249).
 */
export function accurateWorkerCount(mobile = isMobileDevice(), cores = navigator.hardwareConcurrency || 2, memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) {
  return !mobile && cores >= 8 && memory >= 8 ? 4 : auraWorkerCount(mobile, cores, memory)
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
