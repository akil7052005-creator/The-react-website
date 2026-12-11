/// <reference lib="webworker" />
// One AuraFace model off the main thread, so the page doesn't freeze and several faces can be read at once.

import { openAuraModel } from './auraModel'

/** No `input`: only load the model. */
export interface AuraRequest {
  input?: Float32Array
}
export type AuraResponse = { numbers?: Float32Array } | { error: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope
let model: ReturnType<typeof openAuraModel> | null = null

ctx.onmessage = async (e: MessageEvent<AuraRequest>) => {
  try {
    const read = await (model ??= openAuraModel())
    const { input } = e.data
    ctx.postMessage((input ? { numbers: await read(input) } : {}) satisfies AuraResponse)
  } catch (err) {
    ctx.postMessage({ error: (err as Error).message || 'The second face check stopped' } satisfies AuraResponse)
  }
}
