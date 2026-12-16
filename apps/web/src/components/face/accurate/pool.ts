// The Accurate engine's workers (accurate.worker.ts), shared by everything on the page that needs them: each holds
// its own copy of the models (about 350 MB), so a phone or a small computer gets fewer. A photo's faces are found
// by one worker, then read by whichever workers are free.

import { accurateWorkerCount } from '../aura'
import type { AccurateMessage, AccurateRequest, AccurateResponse, Detected, DetectOptions } from './protocol'

export interface Pool {
  /** How many workers there are (photos worth keeping in flight at once). */
  size: number
  /** The faces of a picture, each cut out ready to be read. */
  detect(picture: Blob, options: DetectOptions): Promise<Detected>
  /** One cut-out face's numbers (length 1, see numbers.ts); `mirror`: of the face as seen in a mirror. `input` stays usable. */
  embed(input: Float32Array, mirror?: boolean): Promise<Float32Array>
  /** Which faces of rows `from` to `to` of `all` are at least `min` alike to a later one (see facePairs). */
  pairs(all: Float32Array, size: number, from: number, to: number, min: number): Promise<number[]>
  stop(): void
}

/** Whether this browser can run the Accurate engine at all. */
export const accurateSupported = () =>
  typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap !== 'undefined' && typeof WebAssembly !== 'undefined'

let seq = 0

/** One message to a worker and its answer (a worker is only asked one thing at a time). */
function ask(worker: Worker, message: AccurateMessage, transfer: Transferable[] = []) {
  const id = ++seq
  return new Promise<AccurateResponse & { ok: true }>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<AccurateResponse>) => (e.data.ok ? resolve(e.data) : reject(new Error(e.data.error)))
    worker.onerror = (e) => reject(new Error(e.message || 'The Accurate engine stopped'))
    worker.postMessage({ ...message, id } as AccurateRequest, transfer)
  })
}

/** Hands each job to a worker that is free; the others wait for their turn. */
export function inTurns<W>(workers: W[]) {
  const free = [...workers]
  const waiting: ((w: W) => void)[] = []
  return async <T>(job: (w: W) => Promise<T>): Promise<T> => {
    const w = free.pop() ?? (await new Promise<W>((r) => waiting.push(r)))
    try {
      return await job(w)
    } finally {
      const next = waiting.shift()
      if (next) next(w)
      else free.push(w)
    }
  }
}

/** The workers that could load the models. The first loads alone, so the models are downloaded once. */
async function startWorkers(count: number) {
  if (!accurateSupported()) throw new Error('This browser cannot run the Accurate engine')
  const start = async () => {
    const worker = new Worker(new URL('./accurate.worker.ts', import.meta.url), { type: 'module' })
    try {
      await ask(worker, { op: 'load' })
      return worker
    } catch (e) {
      worker.terminate()
      throw e
    }
  }
  const first = await start()
  const rest = await Promise.all(Array.from({ length: count - 1 }, () => start().catch(() => null)))
  return [first, ...rest.filter((w): w is Worker => w !== null)]
}

async function open(): Promise<Pool> {
  const workers = await startWorkers(accurateWorkerCount())
  const turn = inTurns(workers)
  return {
    size: workers.length,
    detect: (picture, options) => turn(async (w) => (await ask(w, { op: 'detect', picture, options })).detected!),
    embed: (input, mirror) => turn(async (w) => (await ask(w, { op: 'embed', input, mirror })).numbers!),
    pairs: (all, size, from, to, min) => turn(async (w) => (await ask(w, { op: 'pairs', all, size, from, to, min })).pairs!),
    stop: () => workers.forEach((w) => w.terminate()),
  }
}

let pool: Promise<Pool> | null = null
let users = 0

/** Gets the engine ready and returns it. Call closeAccurate() when done. */
export async function loadAccurate(): Promise<Pool> {
  users++
  try {
    return await (pool ??= open().catch((e: unknown) => {
      pool = null
      throw e
    }))
  } catch (e) {
    users--
    throw e
  }
}

/** Ends one use of the engine: when nobody needs it, the workers are stopped and their memory is freed. */
export function closeAccurate() {
  if (users === 0 || --users > 0) return
  const old = pool
  pool = null
  void old?.then((p) => p.stop())
}
