// A face's numbers: AuraFace's 512 followed by SFace's 128, two different models' readings of the same cut-out face.
// Each part is scaled so that the cosine of two joined readings is 65 parts AuraFace's and 35 parts SFace's, and
// everything that compares faces (matching, templates, grouping) works on the joined numbers as it did on one model's.
//
// Measured at the same share of Indian strangers as AuraFace alone (public test pairs): turned faces found 65 -> 77 in
// 100, blurred 85 -> 90, clear 92 -> 94; on 1,200 small (64 px) Indian faces 79 -> 85. More than 35 parts SFace found
// hardly any more, and it takes some lookalike relatives (brothers) for each other more readily than AuraFace does.

export const AURA_NUMBERS = 512
export const SFACE_SHARE = 0.35

const unit = (v: Float32Array, weight = 1) => {
  const length = Math.hypot(...v) || 1
  return v.map((n) => (n * weight) / length)
}

/** The joined reading (length 1) from each model's own numbers. */
export function joinReadings(aura: Float32Array, sface: Float32Array) {
  const out = new Float32Array(aura.length + sface.length)
  out.set(unit(aura, Math.sqrt(1 - SFACE_SHARE)))
  out.set(unit(sface, Math.sqrt(SFACE_SHARE)), aura.length)
  return out
}

/** Two joined readings of one face (as it is, and mirrored) added into one, each model's part on its own. */
export function addReadings(first: Float32Array, second: Float32Array) {
  const sum = first.map((n, i) => n + second[i])
  return sum.length > AURA_NUMBERS ? joinReadings(sum.subarray(0, AURA_NUMBERS), sum.subarray(AURA_NUMBERS)) : unit(sum)
}

/** SFace reads the same cut-out face as AuraFace, but as plain 0 to 255 instead of -1 to 1. */
export const sfaceInput = (auraInput: Float32Array) => auraInput.map((n) => n * 127.5 + 127.5)
