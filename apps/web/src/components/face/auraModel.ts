// The AuraFace model itself: opened once, then asked for one face at a time. It runs in a worker
// (aura.worker.ts), or on the page where the browser can't start one.

const BASE = '/vendor/auraface'
/** The model reads a square picture of this many pixels. */
export const AURA_SIDE = 112

export interface Runtime {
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

/** A file of /public/vendor/auraface as a full address (served as it is, not built into the app). */
export const vendorFile = (file: string) => new URL(`${BASE}/${file}`, self.location.origin).href

let runtime: Promise<Runtime> | null = null

/** The model runtime, loaded once per page or worker (the Accurate engine's face finder runs on the same one). */
export function loadRuntime() {
  return (runtime ??= (async () => {
    const ort = (await import(/* @vite-ignore */ vendorFile('ort.wasm.min.mjs'))) as Runtime
    ort.env.wasm.wasmPaths = vendorFile('')
    // One thread each: more would need the whole site to be cross-origin isolated. Several workers are used instead.
    ort.env.wasm.numThreads = 1
    return ort
  })().catch((e: unknown) => {
    runtime = null
    throw e
  }))
}

/** Loads the runtime and the model; returns "the numbers of this face" (`input`: 3 × 112 × 112, from -1 to 1). */
export async function openAuraModel() {
  const ort = await loadRuntime()
  const parts = await Promise.all(
    ['auraface.1.bin', 'auraface.2.bin'].map(async (file) => {
      const res = await fetch(vendorFile(file))
      if (!res.ok) throw new Error(`Could not load the second face check (${res.status})`)
      return new Uint8Array(await res.arrayBuffer())
    }),
  )
  const model = new Uint8Array(parts[0].length + parts[1].length)
  model.set(parts[0])
  model.set(parts[1], parts[0].length)
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  return async (input: Float32Array) => {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, AURA_SIDE, AURA_SIDE]) })
    return Float32Array.from(out[session.outputNames[0]].data)
  }
}
