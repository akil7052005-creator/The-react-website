// Where a face's five points (eyes, nose tip, mouth corners) must land for AuraFace to read it, and the turn / size /
// shift that brings them there. Plain maths with no browser parts, so a worker can use it too.

export type Point = { x: number; y: number }
export type Affine = [number, number, number, number, number, number]

/** Where the eyes (the left one in the picture first), the nose tip and the mouth corners belong in the 112x112 picture the model reads. */
export const TEMPLATE = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
]

const mean = (list: number[][]) => [list.reduce((t, p) => t + p[0], 0) / list.length, list.reduce((t, p) => t + p[1], 0) / list.length]

/** The turn, size and shift (setTransform order) that bring a face's five points [eyes, nose, mouth corners] to their places. */
export function alignFive(points: Point[]): Affine {
  const source = points.map((p) => [p.x, p.y])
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
