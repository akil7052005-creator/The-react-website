/// <reference lib="webworker" />
// One copy of the Accurate engine off the main thread: YuNet finds the faces on a photo and cuts out each one aligned,
// AuraFace reads one cut-out at a time. Several workers run side by side (pool.ts).

import { alignFive } from '../alignment'
import { AURA_SIDE, loadRuntime, openAuraModel } from '../auraModel'
import { facePairs } from './pairs'
import type { AccurateRequest, AccurateResponse, Detected, DetectOptions } from './protocol'
import { decode, detectionEdges, mirrored, oneEach, oneEachAcross, padded, scaled, toInput, type Found } from './yunet'

const ctx = self as unknown as DedicatedWorkerGlobalScope

type Finder = (input: Float32Array, width: number, height: number) => Promise<Record<string, Float32Array>>
let finder: Promise<Finder> | null = null
let reader: ReturnType<typeof openAuraModel> | null = null

async function openFinder(): Promise<Finder> {
  const ort = await loadRuntime()
  const res = await fetch(new URL('/vendor/yunet/yunet-dynamic.onnx', self.location.origin).href)
  if (!res.ok) throw new Error(`Could not load the face finder (${res.status})`)
  const session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'] })
  return async (input, width, height) => {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]) })
    return Object.fromEntries(session.outputNames.map((name) => [name, out[name].data]))
  }
}

const canvasOf = (width: number, height: number) => new OffscreenCanvas(Math.max(1, width), Math.max(1, height))
/** Pixels are read back from every canvas here, so they stay in memory the page can read from at once. */
const drawing = (canvas: OffscreenCanvas) => {
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  c.imageSmoothingQuality = 'high'
  return c
}

/** The faces of a picture: found on it at a few sizes, each face once. Coordinates are in pixels of `work`. */
async function findFaces(work: OffscreenCanvas, find: Finder): Promise<Found[]> {
  const all: Found[] = []
  for (const edge of detectionEdges(Math.max(work.width, work.height))) {
    const by = edge / Math.max(work.width, work.height)
    const width = Math.max(1, Math.round(work.width * by))
    const height = Math.max(1, Math.round(work.height * by))
    const small = by === 1 ? work : canvasOf(width, height)
    if (small !== work) drawing(small).drawImage(work, 0, 0, width, height)
    const { data } = drawing(small).getImageData(0, 0, width, height)
    const frame = { width: padded(width), height: padded(height) }
    const heads = await find(toInput(data, { width, height }, frame), frame.width, frame.height)
    // Back to the pixels of `work`.
    all.push(...oneEach(decode(heads, frame.width)).map((f) => scaled(f, work.width / width)))
  }
  return oneEachAcross(all)
}

/** The 3 × 112 × 112 picture AuraFace reads, from a face's five points. */
function cutOut(work: OffscreenCanvas, f: Found) {
  const c = drawing(canvasOf(AURA_SIDE, AURA_SIDE))
  c.setTransform(...alignFive(f.points))
  c.drawImage(work, 0, 0)
  const { data } = c.getImageData(0, 0, AURA_SIDE, AURA_SIDE)
  const input = new Float32Array(3 * AURA_SIDE * AURA_SIDE)
  for (let i = 0; i < AURA_SIDE * AURA_SIDE; i++) for (let k = 0; k < 3; k++) input[k * AURA_SIDE * AURA_SIDE + i] = (data[i * 4 + k] - 127.5) / 127.5
  return input
}

async function detect(picture: Blob, o: DetectOptions): Promise<Detected> {
  const find = await (finder ??= openFinder().catch((e: unknown) => {
    finder = null
    throw e
  }))
  const bitmap = await createImageBitmap(picture, { imageOrientation: 'from-image' })
  const by = Math.min(1, o.edge / Math.max(bitmap.width, bitmap.height))
  const work = canvasOf(Math.round(bitmap.width * by), Math.round(bitmap.height * by))
  drawing(work).drawImage(bitmap, 0, 0, work.width, work.height)
  bitmap.close()
  const clamp = (n: number) => Math.min(2, Math.max(-1, n))
  let small = 0
  const faces = (await findFaces(work, find))
    .filter((f) => Math.min(f.w, f.h) >= o.floor)
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .filter((f) => !o.small || Math.min(f.w, f.h) >= o.small.px || ++small <= o.small.max)
    .slice(0, o.maxFaces)
    .map((f) => ({
      box: [clamp(f.x / work.width), clamp(f.y / work.height), clamp(f.w / work.width), clamp(f.h / work.height)] as [number, number, number, number],
      px: Math.min(f.w, f.h),
      score: f.score,
      input: cutOut(work, f),
    }))
  return { aspect: work.width / work.height, faces }
}

ctx.onmessage = async (e: MessageEvent<AccurateRequest>) => {
  const m = e.data
  try {
    if (m.op === 'load') {
      await Promise.all([(finder ??= openFinder()), (reader ??= openAuraModel())])
      ctx.postMessage({ id: m.id, ok: true } satisfies AccurateResponse)
    } else if (m.op === 'detect') {
      const detected = await detect(m.picture, m.options)
      ctx.postMessage({ id: m.id, ok: true, detected } satisfies AccurateResponse, detected.faces.map((f) => f.input.buffer as ArrayBuffer))
    } else if (m.op === 'pairs') {
      ctx.postMessage({ id: m.id, ok: true, pairs: facePairs(m.all, m.size, m.from, m.to, m.min) } satisfies AccurateResponse)
    } else {
      const numbers = await (await (reader ??= openAuraModel()))(m.mirror ? mirrored(m.input, AURA_SIDE) : m.input)
      const length = Math.hypot(...numbers) || 1
      ctx.postMessage({ id: m.id, ok: true, numbers: Float32Array.from(numbers, (n) => n / length) } satisfies AccurateResponse)
    }
  } catch (err) {
    if (m.op === 'load') {
      finder = null
      reader = null
    }
    ctx.postMessage({ id: m.id, ok: false, error: (err as Error).message || 'The Accurate engine stopped' } satisfies AccurateResponse)
  }
}
