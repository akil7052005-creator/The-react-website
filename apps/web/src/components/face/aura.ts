// AuraFace (Apache-2.0): a second, stronger opinion on faces that the first matching only calls "please
// check". It runs in the studio's browser from the files in /public/vendor/auraface (about 80 MB, fetched
// only when there is something to double-check). Nothing it reads is stored or sent anywhere.

const BASE = '/vendor/auraface'
const SIDE = 112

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

interface Runtime {
  env: { wasm: { wasmPaths: string; numThreads: number } }
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown
  InferenceSession: {
    create(model: Uint8Array, options: { executionProviders: string[] }): Promise<{
      inputNames: string[]
      outputNames: string[]
      run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>>
    }>
  }
}

let loaded: Promise<{ ort: Runtime; session: Awaited<ReturnType<Runtime['InferenceSession']['create']>> }> | null = null

export function loadAura() {
  loaded ??= (async () => {
    const at = (file: string) => new URL(`${BASE}/${file}`, window.location.origin).href
    const ort = (await import(/* @vite-ignore */ at('ort.wasm.min.mjs'))) as Runtime
    ort.env.wasm.wasmPaths = at('')
    // One thread: more would need the whole site to be cross-origin isolated.
    ort.env.wasm.numThreads = 1
    const parts = await Promise.all(
      ['auraface.1.bin', 'auraface.2.bin'].map(async (file) => {
        const res = await fetch(at(file))
        if (!res.ok) throw new Error(`Could not load the second face check (${res.status})`)
        return new Uint8Array(await res.arrayBuffer())
      }),
    )
    const model = new Uint8Array(parts[0].length + parts[1].length)
    model.set(parts[0])
    model.set(parts[1], parts[0].length)
    return { ort, session: await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }) }
  })().catch((e: unknown) => {
    loaded = null
    throw e
  })
  return loaded
}

/** AuraFace's 512 numbers (length 1) for the face with these landmarks on this picture. */
export async function auraNumbers(canvas: HTMLCanvasElement, points: Point[]) {
  const { ort, session } = await loadAura()
  const face = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE })
  const ctx = face.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(...alignment(points))
  ctx.drawImage(canvas, 0, 0)
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE)
  const input = new Float32Array(3 * SIDE * SIDE)
  for (let i = 0; i < SIDE * SIDE; i++) for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = (data[i * 4 + c] - 127.5) / 127.5
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) })
  const numbers = out[session.outputNames[0]].data
  const length = Math.hypot(...numbers) || 1
  return Float32Array.from(numbers, (n) => n / length)
}
