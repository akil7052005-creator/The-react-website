// Which of the event's faces are alike, for grouping them by person (see groupFaces in the shared package). On its own
// so the engine's workers, which do this work, don't carry the rest of the shared package.

/** The pairs [i, j, likeness, i, j, likeness, ...] of faces i (from `from` up to `to`) and j (after i) at least `min` alike. */
export function facePairs(all: Float32Array, size: number, from: number, to: number, min: number): number[] {
  const count = all.length / size
  const out: number[] = []
  for (let i = from; i < Math.min(to, count); i++) {
    const a = i * size
    for (let j = i + 1; j < count; j++) {
      const b = j * size
      let s0 = 0
      let s1 = 0
      let s2 = 0
      let s3 = 0
      let k = 0
      for (; k + 3 < size; k += 4) {
        s0 += all[a + k] * all[b + k]
        s1 += all[a + k + 1] * all[b + k + 1]
        s2 += all[a + k + 2] * all[b + k + 2]
        s3 += all[a + k + 3] * all[b + k + 3]
      }
      for (; k < size; k++) s0 += all[a + k] * all[b + k]
      const s = s0 + s1 + s2 + s3
      if (s >= min) out.push(i, j, s)
    }
  }
  return out
}
