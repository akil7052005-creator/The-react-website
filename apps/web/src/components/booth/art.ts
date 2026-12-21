// The selfie booth's filters: Wedmanage's own drawings and heroes, and some public-domain pictures (pictures/). Each part is drawn on a 400 × 520 sheet around
// a face whose eyes are at (163, 236) and (237, 236), whose head is 200 wide and whose chin is at y 360; `anchor`
// says which point of a real face the part follows (place.ts). Shapes may run off the sheet (costumes do).

import * as art from './pictures'

export type Anchor = 'head' | 'eyes' | 'lip' | 'nose' | 'mouth' | 'chin'
export interface Shape {
  d: string
  fill?: string
  /** A top-to-bottom shading instead of `fill`: from y, to y, top colour, bottom colour. */
  grad?: [number, number, string, string]
  stroke?: string
  width?: number
  /** Below 1: glass and shading, which cast no shadow. */
  alpha?: number
  /** A mask with eye holes. */
  evenOdd?: boolean
  /** A comic shout written instead of a shape (`d` is then empty), in `fill` with a `stroke` edge. */
  word?: { text: string; x: number; y: number; size: number; tilt: number }
  /** A ready-made picture drawn instead of a shape (`d` is then empty), turned by `tilt` about its middle. */
  picture?: { src: string; x: number; y: number; w: number; h: number; tilt: number }
}
export interface Part {
  anchor: Anchor
  shapes: Shape[]
}
export type FilterGroup = 'heroes' | 'fun' | 'wedding'
export interface BoothFilter {
  id: string
  name: string
  group: FilterGroup | null
  parts: Part[]
}

export const GROUPS: [FilterGroup, string][] = [
  ['heroes', 'Heroes'],
  ['fun', 'Fun'],
  ['wedding', 'Wedding'],
]

type XY = [number, number]

const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`
const circle = (cx: number, cy: number, r: number) => ellipse(cx, cy, r, r)
const dots = (r: number, ...at: XY[]) => at.map(([x, y]) => circle(x, y, r)).join('')
const EYE_HOLES = ellipse(163, 236, 20, 13) + ellipse(237, 236, 20, 13)

/** `n` points along a curve, for strings of flowers. */
const along = (n: number, [a, b, c, d]: [XY, XY, XY, XY]): XY[] =>
  Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1)
    const u = 1 - t
    const at = (k: 0 | 1) => Math.round(u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k])
    return [at(0), at(1)]
  })

/** Six petals around a middle. */
const flowers = (r: number, at: XY[]) =>
  at
    .map(([x, y]) => dots(r * 0.5, ...Array.from({ length: 6 }, (_, i): XY => [Math.round(x + r * 0.55 * Math.cos((i * Math.PI) / 3)), Math.round(y + r * 0.55 * Math.sin((i * Math.PI) / 3))])) + circle(x, y, r * 0.55))
    .join('')

/** A hero's costume over the shoulders: shaded cloth, side panels, chest lines and the neckline's trim. */
const costume = (light: string, dark: string, trim: string): Shape[] => [
  { d: 'M132 368C104 394 44 392-8 422C-66 456-104 538-112 670L512 670C504 538 466 456 408 422C356 392 296 394 268 368L200 446Z', grad: [380, 580, light, dark] },
  { d: 'M-8 422C40 462 52 560 46 670L-112 670C-104 538-66 456-8 422ZM408 422C360 462 348 560 354 670L512 670C504 538 466 456 408 422Z', fill: '#000000', alpha: 0.24 },
  { d: 'M54 462C92 522 162 534 200 508C238 534 308 522 346 462M200 540L200 670', stroke: '#000000', width: 6, alpha: 0.2 },
  { d: 'M-2 434C34 408 90 406 126 388M402 434C366 408 310 406 274 388', stroke: '#FFFFFF', width: 8, alpha: 0.28 },
  { d: 'M132 368L200 446L268 368', stroke: trim, width: 13 },
]

// A garland: two strings from the neck to one big flower, marigold, jasmine and rose by turns.
const GARLAND: XY[] = [...along(9, [[108, 362], [56, 420], [84, 488], [188, 504]]), ...along(9, [[292, 362], [344, 420], [316, 488], [212, 504]])]
const [marigolds, jasmine, roses] = [0, 1, 2].map((k) => GARLAND.filter((_, i) => i % 3 === k))

const NIGHT_OPENING = 'M132 386C98 344 82 282 86 214C92 134 136 86 200 86C264 86 308 134 314 214C318 282 302 344 268 386'

/** A peacock feather standing on `base`, leaning `lean` degrees from upright. */
const feather = (base: XY, lean: number, length: number): Shape[] => {
  const a = (lean * Math.PI) / 180
  /** `up` along the feather, `side` across it. */
  const at = (up: number, side: number) => `${Math.round(base[0] + up * Math.sin(a) + side * Math.cos(a))} ${Math.round(base[1] - up * Math.cos(a) + side * Math.sin(a))}`
  const k = length / 170
  const eye = (r: number, fill: string, up: number): Shape => {
    const [x, y] = at(up, 0).split(' ').map(Number)
    return { d: circle(x, y, Math.round(r * k)), fill, alpha: 1 }
  }
  return [
    { d: `M${at(length * 0.24, 0)}C${at(length * 0.4, -28 * k)} ${at(length + 12 * k, -38 * k)} ${at(length + 14 * k, 0)}C${at(length + 12 * k, 38 * k)} ${at(length * 0.4, 28 * k)} ${at(length * 0.24, 0)}Z`, grad: [base[1] - length, base[1], '#22B573', '#0B6E5F'], stroke: '#064E45', width: 3 },
    eye(23, '#E8B923', length - 22 * k),
    eye(16, '#11A6B5', length - 24 * k),
    eye(9, '#16276B', length - 26 * k),
    { d: `M${at(0, 0)}L${at(length - 46 * k, 0)}`, stroke: '#FFE9A8', width: 3, alpha: 1 },
  ]
}

/** Small white fangs hanging from a neckline. */
const FANGS = [
  [144, 382],
  [163, 404],
  [182, 426],
  [218, 426],
  [237, 404],
  [256, 382],
]
  .map(([x, y]) => `M${x - 9} ${y}L${x + 9} ${y}L${x} ${y + 30}Z`)
  .join('')

// The comic-book heroes: flat colours inside black ink, a muscle suit, printed dots and a shout.
const INK = '#14101C'

/** Printed-comic dots, shrinking downwards. */
const halftone = (x: number, y: number, cols: number, rows: number, gap: number) =>
  Array.from({ length: rows }, (_, r) => dots(Math.max(2, Math.round(gap * 0.42 * (1 - r / rows))), ...Array.from({ length: cols }, (_, c): XY => [x + c * gap + (r % 2) * (gap / 2), y + r * gap]))).join('')

/** A spiky speech burst with a word in it, up and to the left of the head. */
const shout = (text: string, colour: string): Shape[] => {
  const [cx, cy, spikes] = [34, 70, 11]
  const edge = Array.from({ length: spikes * 2 }, (_, i) => {
    const a = (Math.PI * i) / spikes
    const k = i % 2 ? 0.72 : 1
    return `${Math.round(cx + 78 * k * Math.cos(a))} ${Math.round(cy + 50 * k * Math.sin(a))}`
  })
  return [
    { d: `M${edge.join('L')}Z`, fill: colour, stroke: INK, width: 6 },
    { d: '', fill: '#FFFFFF', stroke: INK, width: 7, word: { text, x: cx, y: cy + 2, size: 30, tilt: -0.14 } },
  ]
}

const comicSuit = (main: string, shade: string, trim: string): Shape[] => [
  { d: 'M132 368C104 394 44 392-8 422C-66 456-104 538-112 670L512 670C504 538 466 456 408 422C356 392 296 394 268 368L200 446Z', fill: main, stroke: INK, width: 8 },
  { d: 'M-8 422C40 462 52 560 46 670L-112 670C-104 538-66 456-8 422ZM408 422C360 462 348 560 354 670L512 670C504 538 466 456 408 422Z', fill: shade, stroke: INK, width: 5 },
  { d: halftone(62, 536, 5, 7, 16) + halftone(266, 536, 5, 7, 16), fill: INK, alpha: 0.3 },
  { d: 'M58 452C84 516 162 530 200 492C238 530 316 516 342 452M200 492L200 670M152 550q24 14 48 0q24 14 48 0M158 592q21 12 42 0q21 12 42 0', stroke: INK, width: 6, alpha: 1 },
  { d: 'M132 368L200 446L268 368', stroke: INK, width: 24 },
  { d: 'M132 368L200 446L268 368', stroke: trim, width: 11 },
]

/** A picture `w` wide with its top left corner at (x, y). */
const picture = ([src, width, height]: art.Art, x: number, y: number, w: number, tilt = 0): Shape => ({ d: '', picture: { src, x, y, w, h: (w * height) / width, tilt } })

/** Glasses or a mask, with its two eye openings (fractions of the picture: left, right, and how far down) `gap` apart on the eyes. */
const specs = (a: art.Art, [left, right, down]: [number, number, number], gap: number): Shape => {
  const w = gap / (right - left)
  return picture(a, 200 - ((left + right) / 2) * w, 236 - (down * w * a[2]) / a[1], w)
}

/** A filter that is one picture. */
const one = (id: string, name: string, group: FilterGroup, anchor: Anchor, shape: Shape): BoothFilter => ({ id, name, group, parts: [{ anchor, shapes: [shape] }] })

/** A rabbit's nose and whiskers. */
const WHISKERS: Shape[] = [
  { d: 'M170 278L104 262M170 288L100 290M170 298L108 318M230 278L296 262M230 288L300 290M230 298L292 318', stroke: '#FFFFFF', width: 4 },
  { d: ellipse(200, 266, 17, 12), grad: [254, 278, '#FFB3C6', '#E8628A'], stroke: '#8F2D4A', width: 3 },
]

export const FILTERS: BoothFilter[] = [
  { id: 'none', name: 'No filter', group: null, parts: [] },
  {
    id: 'samurai',
    name: 'Neon Samurai',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...comicSuit('#2B2B47', '#17172A', '#2CF2FF'),
          { d: 'M2 446L80 486L58 548M398 446L320 486L342 548', stroke: '#2CF2FF', width: 8 },
          { d: 'M200 462L232 480L232 516L200 534L168 516L168 480Z', fill: '#FF2E88', stroke: INK, width: 6 },
          { d: 'M184 498L200 484L216 498L200 512Z', fill: '#FFFFFF', alpha: 1 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          // The neck guard, the helmet, its brim and crest.
          { d: 'M94 196C62 248 44 310 30 372L116 340C106 296 104 250 112 212ZM306 196C338 248 356 310 370 372L284 340C294 296 296 250 288 212Z', fill: '#2B2B47', stroke: INK, width: 7 },
          { d: 'M50 344L104 322M62 308L104 292M350 344L296 322M338 308L296 292', stroke: '#FF2E88', width: 6 },
          { d: 'M84 196C80 96 132 40 200 36C268 40 320 96 316 196C262 170 138 170 84 196Z', fill: '#2B2B47', stroke: INK, width: 7 },
          { d: 'M140 62C118 92 110 130 110 172M260 62C282 92 290 130 290 172', stroke: '#4B4B78', width: 7, alpha: 1 },
          { d: 'M182 116L92 20L154 48L196 94ZM218 116L308 20L246 48L204 94Z', fill: '#FF2E88', stroke: INK, width: 6 },
          { d: 'M200 80L222 94L222 124L200 138L178 124L178 94Z', fill: '#2CF2FF', stroke: INK, width: 6 },
          { d: 'M66 202C130 154 270 154 334 202L320 224C264 190 136 190 80 224Z', fill: '#3A3A5E', stroke: INK, width: 6 },
          { d: 'M84 210C140 172 260 172 316 210', stroke: '#2CF2FF', width: 6 },
          ...shout('SWISH!', '#FF2E88'),
        ],
      },
      {
        anchor: 'lip',
        shapes: [
          { d: 'M132 282C156 266 182 272 200 282C218 272 244 266 268 282C266 330 238 360 200 370C162 360 134 330 132 282Z', fill: '#23233A', stroke: INK, width: 7 },
          { d: 'M166 310H234M172 328H228M184 346H216', stroke: '#2CF2FF', width: 6 },
        ],
      },
    ],
  },
  {
    id: 'mecha',
    name: 'Mecha Guardian',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...comicSuit('#F4F6FA', '#BCC3D3', '#FF7A1A'),
          { d: 'M-34 448L10 394L104 388L86 448L-6 486ZM434 448L390 394L296 388L314 448L406 486Z', fill: '#FF7A1A', stroke: INK, width: 8 },
          { d: 'M10 420L80 410M18 440L72 430M390 420L320 410M382 440L328 430', stroke: INK, width: 6 },
          { d: 'M148 458H252L240 540H160Z', fill: '#2A2E3A', stroke: INK, width: 7 },
          { d: 'M166 478H234M170 498H230M174 518H226', stroke: '#27E0FF', width: 9 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M98 110L56 22M302 110L344 22', stroke: INK, width: 11 },
          { d: circle(56, 22, 14) + circle(344, 22, 14), fill: '#27E0FF', stroke: INK, width: 5 },
          { d: 'M80 240C66 110 122 36 200 34C278 36 334 110 320 240L294 234C298 180 284 146 260 132H140C116 146 102 180 106 234Z', fill: '#F4F6FA', stroke: INK, width: 8 },
          { d: 'M152 36H248L232 126H168Z', fill: '#FF7A1A', stroke: INK, width: 7 },
          { d: 'M200 46V116', stroke: INK, width: 6 },
          { d: 'M58 196H104V272H58L44 254V214ZM342 196H296V272H342L356 254V214Z', fill: '#FF7A1A', stroke: INK, width: 7 },
          { d: 'M58 218H92M58 234H92M58 250H92M342 218H308M342 234H308M342 250H308', stroke: INK, width: 6 },
          ...shout('BZZT!', '#FF7A1A'),
        ],
      },
      {
        anchor: 'eyes',
        shapes: [
          { d: 'M108 212H292L282 262L228 268L200 250L172 268L118 262Z', fill: '#27E0FF', alpha: 0.34 },
          { d: 'M108 212H292L282 262L228 268L200 250L172 268L118 262Z', stroke: INK, width: 8 },
          { d: 'M126 224H166M132 236H150', stroke: '#FFFFFF', width: 5, alpha: 0.9 },
        ],
      },
    ],
  },
  {
    id: 'dragon',
    name: 'Dragon Warden',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...comicSuit('#178A52', '#0C5032', '#FFC53D'),
          { d: 'M-30 450L-22 388L14 420L32 366L56 412L88 372L100 414L60 440L6 470ZM430 450L422 388L386 420L368 366L344 412L312 372L300 414L340 440L394 470Z', fill: '#FFC53D', stroke: INK, width: 7 },
          { d: 'M96 470q16 18 32 0q16 18 32 0M240 470q16 18 32 0q16 18 32 0M112 500q16 18 32 0M256 500q16 18 32 0', stroke: '#7FE0A8', width: 6 },
          { d: 'M200 454L240 500L200 548L160 500Z', fill: '#FF9F1C', stroke: INK, width: 7 },
          { d: 'M200 470L218 500L200 530L182 500Z', fill: '#FFE08A', alpha: 1 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          // Horns, side fins, the scaled cowl and its golden brow.
          { d: 'M122 96C96 60 62 36 24 40C50 6 122 10 158 68ZM278 96C304 60 338 36 376 40C350 6 278 10 242 68Z', fill: '#FFF2D6', stroke: INK, width: 7 },
          { d: 'M86 194L32 166L60 214L18 226L76 256ZM314 194L368 166L340 214L382 226L324 256Z', fill: '#2FB872', stroke: INK, width: 7 },
          { d: 'M80 240C68 118 126 46 200 44C274 46 332 118 320 240L290 228C286 182 268 158 240 150L200 186L160 150C132 158 114 182 110 228Z', fill: '#178A52', stroke: INK, width: 8 },
          { d: 'M150 76q14 16 28 0q14 16 28 0q14 16 28 0q10 12 20 2M124 104q14 16 28 0q14 16 28 0M220 104q14 16 28 0q14 16 28 0M106 134q14 16 28 0M266 134q14 16 28 0', stroke: '#7FE0A8', width: 5, alpha: 1 },
          { d: 'M100 172C138 138 176 148 200 178C224 148 262 138 300 172L286 190C256 168 228 176 200 206C172 176 144 168 114 190Z', fill: '#FFC53D', stroke: INK, width: 6 },
          { d: 'M200 62L214 88L200 118L186 88Z', fill: '#FF9F1C', stroke: INK, width: 5 },
          ...shout('ROAR!', '#FF9F1C'),
        ],
      },
      {
        anchor: 'eyes',
        shapes: [{ d: 'M124 268q10 12 20 0q10 12 20 0M134 284q10 12 20 0M236 268q10 12 20 0q10 12 20 0M246 284q10 12 20 0', stroke: '#2FB872', width: 4, alpha: 1 }],
      },
    ],
  },
  {
    id: 'tiger',
    name: 'Tiger Warrior',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#8A4B1A', '#2B1606', '#FF9F2E'),
          // Striped shoulder plates.
          { d: 'M-22 440C8 396 62 382 112 388C98 426 62 456 4 470ZM422 440C392 396 338 382 288 388C302 426 338 456 396 470Z', grad: [382, 470, '#FF9F2E', '#D4590A'], stroke: '#2B1606', width: 5 },
          { d: 'M14 410L34 438L22 452L6 424ZM48 394L62 426L52 438L38 402ZM386 410L366 438L378 452L394 424ZM352 394L338 426L348 438L362 402Z', fill: '#1A0D04', alpha: 1 },
          { d: FANGS, grad: [382, 456, '#FFFFFF', '#E9DFC8'], stroke: '#5A4A2A', width: 2 },
          // A golden paw.
          { d: ellipse(200, 516, 26, 21) + dots(11, [166, 494], [186, 474], [214, 474], [234, 494]), grad: [463, 537, '#FFE08A', '#D99100'], stroke: '#5A2600', width: 3 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M104 156C74 108 80 58 94 40C130 46 166 82 176 116ZM296 156C326 108 320 58 306 40C270 46 234 82 224 116Z', grad: [40, 156, '#FFA63A', '#E0620D'], stroke: '#3A1800', width: 5 },
          { d: 'M112 132C96 104 96 78 102 64C126 74 148 94 156 114ZM288 132C304 104 304 78 298 64C274 74 252 94 244 114Z', grad: [64, 132, '#FFE4CF', '#F2A78C'], alpha: 1 },
          { d: 'M90 62L94 40L118 46L104 54ZM310 62L306 40L282 46L296 54Z', fill: '#1A0D04', alpha: 1 },
        ],
      },
      {
        anchor: 'eyes',
        shapes: [
          { d: 'M200 148C244 148 284 168 296 210C306 246 302 290 280 318C264 334 246 324 234 310C224 298 212 294 200 294C188 294 176 298 166 310C154 324 136 334 120 318C98 290 94 246 104 210C116 168 156 148 200 148Z' + ellipse(163, 236, 22, 14) + ellipse(237, 236, 22, 14), grad: [150, 326, '#FFA63A', '#E0620D'], stroke: '#3A1800', width: 4, evenOdd: true },
          // White brows and muzzle.
          { d: 'M130 200C156 196 182 208 197 228C174 218 148 216 130 200ZM270 200C244 196 218 208 203 228C226 218 252 216 270 200Z', fill: '#FFF8EC', stroke: '#1A0D04', width: 4, alpha: 1 },
          { d: 'M200 280C214 266 244 272 242 290C240 308 214 310 200 292C186 310 160 308 158 290C156 272 186 266 200 280Z', fill: '#FFF8EC', alpha: 1 },
          { d: 'M200 150L210 196L200 216L190 196ZM164 158L180 194L172 204L152 170ZM236 158L220 194L228 204L248 170ZM102 222L140 240L106 246ZM101 260L138 264L108 282ZM298 222L260 240L294 246ZM299 260L262 264L292 282Z', fill: '#1A0D04', alpha: 1 },
          { d: 'M188 266Q200 260 212 266Q210 280 200 285Q190 280 188 266Z', fill: '#2A1008', alpha: 1 },
          { d: 'M162 290L104 280M162 298L108 308M238 290L296 280M238 298L292 308', stroke: '#FFF8EC', width: 3, alpha: 1 },
        ],
      },
    ],
  },
  {
    id: 'peacock',
    name: 'Peacock Queen',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#1E74D2', '#062A5A', '#FFD166'),
          // Feathers on the shoulders, then the necklace and its pendant.
          ...feather([96, 470], -74, 120),
          ...feather([98, 470], -46, 104),
          ...feather([304, 470], 74, 120),
          ...feather([302, 470], 46, 104),
          { d: 'M132 378C142 452 172 486 200 488C228 486 258 452 268 378', stroke: '#FFD166', width: 8 },
          { d: dots(8, [137, 408], [148, 440], [167, 468], [233, 468], [252, 440], [263, 408]), fill: '#FFF8EC', stroke: '#B08A2E', width: 2 },
          { d: 'M200 482C226 508 230 542 200 552C170 542 174 508 200 482Z', grad: [482, 552, '#FFE08A', '#C98200'], stroke: '#6B4A00', width: 3 },
          { d: ellipse(200, 524, 13, 17), grad: [507, 541, '#5FF0E0', '#0B7C8C'], alpha: 1 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          ...feather([200, 182], -68, 140),
          ...feather([200, 182], 68, 140),
          ...feather([200, 180], -45, 164),
          ...feather([200, 180], 45, 164),
          ...feather([200, 178], -22, 180),
          ...feather([200, 178], 22, 180),
          ...feather([200, 176], 0, 188),
          { d: 'M94 194C134 140 266 140 306 194L298 208C258 170 142 170 102 208Z', grad: [148, 208, '#FFE08A', '#C98200'], stroke: '#8A5200', width: 3 },
          { d: dots(5, [130, 176], [156, 164], [244, 164], [270, 176]), fill: '#FFF8EC', alpha: 1 },
          { d: 'M200 138C214 156 216 172 200 180C184 172 186 156 200 138Z', grad: [138, 180, '#5FF0E0', '#0B7C8C'], stroke: '#FFE9A8', width: 3 },
          // A forehead drop and the earrings.
          { d: 'M200 178L200 196', stroke: '#FFD166', width: 4 },
          { d: circle(200, 204, 9), grad: [195, 213, '#FF7B7B', '#A4161A'], stroke: '#FFE9A8', width: 3 },
          { d: circle(90, 258, 9) + circle(310, 258, 9), grad: [249, 267, '#FFE08A', '#C98200'], stroke: '#8A5200', width: 2 },
          { d: 'M90 266L90 284M310 266L310 284', stroke: '#FFD166', width: 3 },
          { d: 'M70 312C70 274 110 274 110 312ZM290 312C290 274 330 274 330 312Z', grad: [282, 312, '#FFE08A', '#C98200'], stroke: '#8A5200', width: 3 },
          { d: dots(5, [74, 319], [90, 322], [106, 319], [294, 319], [310, 322], [326, 319]), fill: '#FFF8EC', alpha: 1 },
        ],
      },
    ],
  },
  {
    id: 'commander',
    name: 'Royal Commander',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#D3D9E4', '#565E75', '#D4A017'),
          // A maroon cloak from the shoulders, plates over it, and a golden crown on the chest.
          { d: 'M-4 420C24 406 56 400 86 400C54 474 34 564 30 670L-112 670C-104 538-66 456-4 420ZM404 420C376 406 344 400 314 400C346 474 366 564 370 670L512 670C504 538 466 456 404 420Z', grad: [400, 600, '#A61E3A', '#4E0716'], stroke: '#D4A017', width: 6 },
          { d: 'M-30 452C-14 400 50 378 118 388C110 424 70 454-6 484ZM430 452C414 400 350 378 282 388C290 424 330 454 406 484Z', grad: [380, 484, '#F2F5FA', '#7D869B'], stroke: '#D4A017', width: 7 },
          { d: 'M-12 454C8 420 50 404 94 402M412 454C392 420 350 404 306 402', stroke: '#59617A', width: 5, alpha: 1 },
          { d: dots(15, [112, 394], [288, 394]), grad: [379, 409, '#FFE28A', '#B07D00'], stroke: '#6B4A00', width: 3 },
          { d: 'M168 534L162 478L184 498L200 462L216 498L238 478L232 534Z', grad: [462, 534, '#FFE28A', '#C08A00'], stroke: '#6B4A00', width: 4 },
          { d: circle(200, 514, 10), grad: [504, 524, '#FF6B6B', '#8E0E16'], stroke: '#FFF3B0', width: 3 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          // The plume, the helmet and its cheek guards.
          { d: 'M142 58C128-6 190-24 252-20C324-14 374 40 370 132C342 76 314 52 272 56C244 24 186 22 142 58Z', grad: [-22, 132, '#E02B44', '#6E0A1A'], stroke: '#3D0610', width: 4 },
          { d: 'M172 22C200-4 260-6 300 20M278 40C312 40 340 62 352 92', stroke: '#FF8A99', width: 6, alpha: 0.7 },
          { d: 'M84 204C74 98 128 34 200 30C272 34 326 98 316 204C300 180 274 166 246 164L214 170L200 200L186 170L154 164C126 166 100 180 84 204Z', grad: [30, 204, '#EEF1F7', '#6F788E'], stroke: '#2E3448', width: 5 },
          { d: 'M90 180C124 142 160 148 188 156L200 180L212 156C240 148 276 142 310 180', stroke: '#D4A017', width: 13 },
          { d: 'M200 32L200 150', stroke: '#D4A017', width: 11 },
          { d: 'M112 122C124 84 146 62 172 52', stroke: '#FFFFFF', width: 9, alpha: 0.7 },
          { d: 'M84 200C76 262 90 314 132 350L148 336C122 298 112 246 122 188ZM316 200C324 262 310 314 268 350L252 336C278 298 288 246 278 188Z', grad: [190, 350, '#DCE1EC', '#646D84'], stroke: '#D4A017', width: 5 },
          { d: dots(7, [118, 156], [150, 138], [250, 138], [282, 156], [104, 244], [296, 244]), grad: [130, 250, '#FFE28A', '#B07D00'], alpha: 1 },
          { d: circle(200, 112, 17), grad: [95, 129, '#FF6B6B', '#8E0E16'], stroke: '#FFE28A', width: 5 },
        ],
      },
    ],
  },
  {
    id: 'sun',
    name: 'Sun Champion',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#FFF8E7', '#D9CBA6', '#F4A100'),
          // The cape's standing collar, beside the jaw.
          { d: 'M134 372C104 358 66 326 36 268C24 334 18 390-18 430C40 396 98 402 134 372ZM266 372C296 358 334 326 364 268C376 334 382 390 418 430C360 396 302 402 266 372Z', grad: [280, 430, '#FFB000', '#D9480F'], stroke: '#FFD45A', width: 4 },
          { d: flowers(34, [[200, 492]]), grad: [458, 526, '#FFD84D', '#F08C00'], stroke: '#8A5200', width: 2 },
          { d: circle(200, 492, 13), fill: '#FFF3B0' },
          { d: dots(14, [116, 398], [284, 398]), grad: [384, 412, '#FFE28A', '#C98200'], stroke: '#8A5200', width: 2 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M94 184C130 140 270 140 306 184L300 202C258 166 142 166 100 202Z', grad: [150, 200, '#FFE28A', '#D99100'], stroke: '#8A5200', width: 3 },
          { d: 'M200 80L212 124L244 98L232 138L278 134L238 158L200 168L162 158L122 134L168 138L156 98L188 124Z', grad: [80, 168, '#FFE766', '#F08C00'], stroke: '#8A5200', width: 3 },
          { d: circle(200, 150, 15), grad: [135, 165, '#FF8A3D', '#C92A2A'], stroke: '#FFF3B0', width: 4 },
        ],
      },
    ],
  },
  {
    id: 'night',
    name: 'Night Watch',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#2C3A63', '#0F162C', '#C9D1E0'),
          { d: 'M200 454L211 481L246 492L211 503L200 534L189 503L154 492L189 481Z', grad: [454, 534, '#FFFFFF', '#8C99B5'], stroke: '#0F162C', width: 3 },
          { d: circle(200, 492, 7), fill: '#1D2744' },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M62 426C8 336 6 140 90 50C124 14 166-12 206-18C248-12 298 12 334 50C420 142 410 338 338 426L268 386C302 344 318 282 314 214C308 134 264 86 200 86C136 86 92 134 86 214C82 282 98 344 132 386Z', grad: [-18, 420, '#33436F', '#141C36'], stroke: '#0B1022', width: 5 },
          { d: NIGHT_OPENING, stroke: '#000000', width: 20, alpha: 0.22 },
          { d: NIGHT_OPENING, stroke: '#6C82B8', width: 7 },
          { d: 'M204-14C196 14 196 50 200 82M96 76C60 130 40 220 50 300M308 74C346 130 366 220 354 300', stroke: '#000000', width: 6, alpha: 0.3 },
          { d: dots(17, [126, 394], [274, 394]), grad: [378, 410, '#FFFFFF', '#8C99B5'], stroke: '#0F162C', width: 3 },
        ],
      },
      {
        anchor: 'eyes',
        shapes: [
          { d: 'M96 212C124 198 172 204 200 222C228 204 276 198 304 212C300 244 282 264 252 264C228 264 212 250 200 240C188 250 172 264 148 264C118 264 100 244 96 212Z' + EYE_HOLES, grad: [200, 264, '#F1F4FA', '#93A0BC'], stroke: '#141C36', width: 4, evenOdd: true },
        ],
      },
    ],
  },
  {
    id: 'spark',
    name: 'Thunder Spark',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#7444DF', '#2E1670', '#FFE14D'),
          { d: 'M222 452L166 520L196 520L176 574L240 494L208 494L238 452Z', grad: [452, 574, '#FFF27A', '#F59F00'], stroke: '#5C3D00', width: 4 },
          { d: 'M46 448L96 466L78 478L128 500M354 448L304 466L322 478L272 500', stroke: '#FFE14D', width: 9 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M94 182C136 144 264 144 306 182L300 202C258 170 142 170 100 202Z', grad: [150, 200, '#8C5CF0', '#3B1E8A'], stroke: '#FFE14D', width: 4 },
          { d: 'M222 60L160 156L194 156L174 214L246 122L210 122L244 60Z', grad: [60, 214, '#FFF27A', '#F59F00'], stroke: '#5C3D00', width: 4 },
          { d: 'M98 178L40 92L70 128L24 108L66 164L34 160L90 206ZM302 178L360 92L330 128L376 108L334 164L366 160L310 206Z', grad: [92, 206, '#FFF27A', '#F59F00'], stroke: '#5C3D00', width: 3 },
          { d: 'M146 262L122 290L137 290L128 312L158 280L142 280L156 262Z', fill: '#FFE14D', stroke: '#5C3D00', width: 2 },
          { d: 'M28 240L6 256L30 262L10 286M372 240L394 256L370 262L390 286', stroke: '#9BE7FF', width: 7 },
        ],
      },
    ],
  },
  {
    id: 'wave',
    name: 'Wave Rider',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#17A2A8', '#07525C', '#FF8A75'),
          { d: 'M200 458C230 458 246 480 242 500C236 534 200 540 200 540C200 540 164 534 158 500C154 480 170 458 200 458Z', grad: [458, 540, '#FFC9BC', '#F0624A'], stroke: '#8F2D1E', width: 3 },
          { d: 'M200 534L172 480M200 534L188 466M200 534L212 466M200 534L228 480', stroke: '#8F2D1E', width: 3 },
          { d: 'M46 470q22-20 44 0t44 0M266 470q22-20 44 0t44 0M58 506q22-20 44 0t44 0M254 506q22-20 44 0t44 0', stroke: '#9FF3EA', width: 7 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M92 184C92 144 110 112 144 106C172 102 180 128 162 140C156 128 142 132 144 146C152 94 180 56 224 52C264 52 280 86 262 106C252 92 232 98 236 116C250 98 282 100 296 124C308 144 308 164 308 184C244 148 156 148 92 184Z', grad: [52, 184, '#7FF0E8', '#0B7C8C'], stroke: '#064A55', width: 3 },
          { d: 'M104 160C110 132 126 116 146 114M158 120C172 84 196 66 226 64C248 64 262 76 262 90M248 112C268 110 288 124 296 150', stroke: '#FFFFFF', width: 6, alpha: 0.85 },
          { d: dots(7, [116, 168], [142, 158], [170, 153], [200, 151], [230, 153], [258, 158], [284, 168]), grad: [144, 176, '#FFFFFF', '#CFE8F0'] },
          { d: 'M94 258q-20 32 0 46q20-14 0-46ZM308 258q-20 32 0 46q20-14 0-46Z', grad: [258, 304, '#C8FBFF', '#2BB8D6'], stroke: '#0B7C8C', width: 2 },
        ],
      },
    ],
  },
  {
    id: 'flame',
    name: 'Flame Heart',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#6B1D6E', '#2A0B2E', '#FF9F1C'),
          { d: 'M200 544C146 508 148 466 174 458C190 456 200 470 200 480C200 470 210 456 226 458C252 466 254 508 200 544Z', grad: [456, 544, '#FFD166', '#E8380D'], stroke: '#FFF0C2', width: 4 },
        ],
      },
      {
        anchor: 'eyes',
        shapes: [{ d: 'M96 204C128 196 176 200 200 220C224 200 272 196 304 204C296 240 290 276 246 266C226 260 210 246 200 244C190 246 174 260 154 266C110 276 104 240 96 204Z' + EYE_HOLES, grad: [196, 270, '#FF9F1C', '#D62800'], stroke: '#FFD166', width: 4, evenOdd: true }],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M120 176C90 134 112 104 110 76C142 96 148 118 142 134C136 86 184 66 186 12C234 46 250 90 236 126C236 104 254 90 272 72C268 108 310 126 280 176C236 150 164 150 120 176Z', grad: [12, 176, '#FFD166', '#E8380D'], stroke: '#9B2400', width: 3 },
          { d: 'M162 160C148 126 180 114 184 82C214 104 230 130 218 156C202 148 180 150 162 160Z', grad: [82, 160, '#FFF3B0', '#FF9F1C'] },
        ],
      },
    ],
  },
  {
    id: 'leaf',
    name: 'Leaf Guard',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#2E8B57', '#0F3D26', '#8FE3A8'),
          { d: 'M200 454C248 476 250 528 200 550C150 528 152 476 200 454Z', grad: [454, 550, '#FFE08A', '#D99100'], stroke: '#7A5200', width: 3 },
          { d: 'M200 462L200 542M200 488L180 476M200 488L220 476M200 514L178 500M200 514L222 500', stroke: '#7A5200', width: 3 },
        ],
      },
      {
        anchor: 'eyes',
        shapes: [{ d: 'M200 224C168 192 126 196 84 188C96 248 154 290 200 246C246 290 304 248 316 188C274 196 232 192 200 224Z' + EYE_HOLES, grad: [188, 270, '#6FD08C', '#1F6F43'], stroke: '#D9F7DF', width: 3, evenOdd: true }],
      },
      {
        anchor: 'head',
        shapes: [
          { d: 'M94 186C136 140 264 140 306 186', stroke: '#2E7D32', width: 12 },
          { d: 'M130 158C96 140 98 98 100 86C136 98 148 128 130 158ZM200 146C166 112 188 66 200 48C212 66 234 112 200 146ZM270 158C304 140 302 98 300 86C264 98 252 128 270 158Z', grad: [50, 158, '#9BE7A8', '#2E8B45'], stroke: '#1B5E20', width: 3 },
          { d: 'M200 140L200 70M128 150L108 104M272 150L292 104', stroke: '#1B5E20', width: 3 },
          { d: flowers(15, [[164, 150], [236, 150], [102, 180], [298, 180]]), grad: [135, 195, '#FFC2D4', '#F06292'] },
          { d: dots(5, [164, 150], [236, 150], [102, 180], [298, 180]), fill: '#FFF3B0' },
        ],
      },
    ],
  },
  {
    id: 'pilot',
    name: 'Star Pilot',
    group: 'heroes',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          ...costume('#EEF0F8', '#9AA0B8', '#7C5CFC'),
          { d: 'M156 462h88a8 8 0 0 1 8 8v46a8 8 0 0 1-8 8h-88a8 8 0 0 1-8-8v-46a8 8 0 0 1 8-8Z', fill: '#14102A', stroke: '#7C5CFC', width: 4 },
          { d: circle(178, 492, 9), fill: '#19C3C0' },
          { d: circle(204, 492, 9), fill: '#FFB703' },
          { d: 'M222 484h18M222 498h18', stroke: '#FFFFFF', width: 4 },
          { d: dots(17, [66, 456], [334, 456]), grad: [439, 473, '#9D85FF', '#4C33B8'], stroke: '#FFFFFF', width: 3 },
        ],
      },
      {
        anchor: 'head',
        shapes: [
          { d: circle(204, 208, 220), fill: '#B8DCFF', alpha: 0.11 },
          { d: circle(204, 208, 220), stroke: '#EAF2FF', width: 12 },
          { d: circle(204, 208, 206), stroke: '#8FB8FF', width: 4, alpha: 0.5 },
          { d: 'M46 122C74 66 122 26 182 14M36 160C38 152 40 146 42 140', stroke: '#FFFFFF', width: 14, alpha: 0.75 },
          { d: 'M-16 176h26a10 10 0 0 1 10 10v56a10 10 0 0 1-10 10h-26a10 10 0 0 1-10-10v-56a10 10 0 0 1 10-10ZM398 176h26a10 10 0 0 1 10 10v56a10 10 0 0 1-10 10h-26a10 10 0 0 1-10-10v-56a10 10 0 0 1 10-10Z', grad: [176, 252, '#9D85FF', '#4C33B8'], stroke: '#FFFFFF', width: 3 },
          { d: 'M116 404H292a24 24 0 0 1 0 48H116a24 24 0 0 1 0-48Z', grad: [404, 452, '#9D85FF', '#4C33B8'], stroke: '#FFFFFF', width: 4 },
          { d: 'M408-6l8 20l20 8l-20 8l-8 20l-8-20l-20-8l20-8ZM-8 330l6 15l15 6l-15 6l-6 15l-6-15l-15-6l15-6Z', fill: '#FFE14D' },
        ],
      },
    ],
  },
  {
    id: 'glasses',
    name: 'Gold Glasses',
    group: 'fun',
    parts: [
      {
        anchor: 'eyes',
        shapes: [
          { d: circle(163, 238, 33) + circle(237, 238, 33), grad: [205, 271, '#FFFFFF', '#FFD166'], alpha: 0.14 },
          { d: circle(163, 238, 33) + circle(237, 238, 33), stroke: '#9C6B00', width: 9 },
          { d: circle(163, 238, 33) + circle(237, 238, 33), stroke: '#FFD166', width: 5 },
          { d: 'M196 232Q200 224 204 232M130 232L96 226M270 232L304 226', stroke: '#FFD166', width: 6 },
          { d: 'M142 228C146 218 154 212 162 212M216 228C220 218 228 212 236 212', stroke: '#FFFFFF', width: 4, alpha: 0.8 },
        ],
      },
    ],
  },
  {
    id: 'moustache',
    name: 'Moustache',
    group: 'fun',
    parts: [{ anchor: 'lip', shapes: [{ d: 'M200 283C182 262 152 264 134 284C120 298 100 292 90 264C88 314 142 332 200 300C258 332 312 314 310 264C300 292 280 298 266 284C248 264 218 262 200 283Z', grad: [262, 318, '#3A241A', '#0F0806'], stroke: '#0F0806', width: 2 }] }],
  },
  {
    id: 'dog',
    name: 'Puppy',
    group: 'fun',
    parts: [
      {
        anchor: 'head',
        shapes: [
          { d: 'M130 110C80 70 30 122 46 228C86 228 118 176 142 132ZM270 110C320 70 370 122 354 228C314 228 282 176 258 132Z', grad: [80, 228, '#B07D52', '#6B4327'], stroke: '#4A2D18', width: 4 },
          { d: 'M118 116C88 102 64 140 70 196C94 182 114 152 128 128ZM282 116C312 102 336 140 330 196C306 182 286 152 272 128Z', grad: [102, 196, '#FFD3C7', '#E79A8B'] },
        ],
      },
      { anchor: 'mouth', shapes: [{ d: 'M176 322C172 388 228 388 224 322Z', grad: [322, 372, '#FF9DB0', '#E8486C'], stroke: '#A8324F', width: 2 }, { d: 'M200 324L200 352', stroke: '#A8324F', width: 3 }] },
      { anchor: 'nose', shapes: [{ d: ellipse(200, 266, 28, 20), grad: [246, 286, '#4A3A34', '#0F0806'] }, { d: ellipse(191, 258, 9, 5), fill: '#FFFFFF', alpha: 0.65 }] },
    ],
  },
  {
    id: 'crown',
    name: 'Crown',
    group: 'wedding',
    parts: [
      {
        anchor: 'head',
        shapes: [
          { d: 'M106 166L98 48L150 98L200 12L250 98L302 48L294 166Q200 134 106 166Z', grad: [12, 166, '#FFE08A', '#C98200'], stroke: '#8A5200', width: 4 },
          { d: 'M108 140Q200 108 292 140', stroke: '#8A5200', width: 4 },
          { d: circle(200, 98, 14), grad: [84, 112, '#FF6B6B', '#A4161A'], stroke: '#FFF3B0', width: 3 },
          { d: dots(10, [142, 116], [258, 116]), grad: [106, 126, '#7FF0E8', '#0B7C8C'], stroke: '#FFF3B0', width: 3 },
          { d: dots(6, [128, 146], [152, 140], [176, 137], [200, 136], [224, 137], [248, 140], [272, 146]), fill: '#FFF8DC' },
          { d: dots(10, [98, 46], [200, 10], [302, 46]), grad: [0, 56, '#FFFFFF', '#FFD166'] },
        ],
      },
    ],
  },
  {
    id: 'turban',
    name: 'Pagdi',
    group: 'wedding',
    parts: [
      {
        anchor: 'head',
        shapes: [
          { d: 'M292 158C358 188 376 290 352 380L312 362C330 286 314 214 272 188Z', grad: [158, 380, '#E5383B', '#8E0E16'], stroke: '#FFB703', width: 3 },
          { d: 'M68 196C40 76 118 10 205 10C292 10 362 76 332 196C272 134 128 134 68 196Z', grad: [10, 196, '#F5524F', '#B1121B'], stroke: '#7A0A11', width: 3 },
          { d: 'M80 150C136 84 238 58 318 106M94 104C146 50 224 34 282 46M136 156C190 108 262 106 326 156', stroke: '#FFB703', width: 8 },
          { d: 'M84 164C140 98 240 74 322 122M100 116C150 66 222 50 290 60', stroke: '#7A0A11', width: 5, alpha: 0.5 },
          { d: 'M70 192C130 134 270 134 330 192', stroke: '#FFD166', width: 9 },
          { d: 'M200 122C170 88 180 28 218-10C236 36 232 90 200 122Z', grad: [-10, 122, '#FFFFFF', '#FFD166'], stroke: '#C98200', width: 3 },
          { d: circle(200, 126, 20), grad: [106, 146, '#FFE08A', '#C98200'], stroke: '#8A5200', width: 3 },
          { d: circle(200, 126, 9), grad: [117, 135, '#7FF0E8', '#0B7C8C'] },
        ],
      },
    ],
  },
  {
    id: 'garland',
    name: 'Garland',
    group: 'wedding',
    parts: [
      {
        anchor: 'chin',
        shapes: [
          { d: 'M108 362C56 420 84 488 200 506C316 488 344 420 292 362', stroke: '#2E7D32', width: 22 },
          { d: flowers(27, marigolds), grad: [362, 560, '#FFB627', '#F77F00'] },
          { d: flowers(25, jasmine), grad: [362, 560, '#FFFFFF', '#F1E9D8'] },
          { d: flowers(26, roses), grad: [362, 560, '#F4525A', '#B3101C'] },
          { d: dots(8, ...marigolds), fill: '#C85A00' },
          { d: dots(7, ...jasmine), fill: '#FFC53D' },
          { d: dots(8, ...roses), fill: '#7A0A11' },
          { d: 'M178 518C150 522 138 544 138 554C164 556 182 542 186 528ZM222 518C250 522 262 544 262 554C236 556 218 542 214 528Z', fill: '#2E7D32' },
          { d: flowers(32, [[200, 506]]), grad: [474, 538, '#F4525A', '#9B0C17'] },
          { d: dots(10, [200, 506]), fill: '#FFC53D' },
        ],
      },
    ],
  },
  {
    id: 'bunny',
    name: 'Bunny',
    group: 'fun',
    parts: [
      { anchor: 'head', shapes: [picture(art.BUNNY_LEFT, 62, 4, 124), picture(art.BUNNY_RIGHT, 214, 4, 124)] },
      { anchor: 'nose', shapes: WHISKERS },
    ],
  },
  {
    id: 'butterflies',
    name: 'Butterflies',
    group: 'fun',
    parts: [{ anchor: 'head', shapes: [picture(art.BUTTERFLY_MONARCH, 10, 48, 118, -0.2), picture(art.BUTTERFLY_BLUE, 262, 18, 134, 0.25), picture(art.BUTTERFLY_PINK, 304, 200, 98, 0.2), picture(art.BUTTERFLY_PINK, 140, 40, 74, -0.15), picture(art.BUTTERFLY_BLUE, 14, 240, 76, -0.35)] }],
  },
  one('party', 'Party Hat', 'fun', 'head', picture(art.PARTY_HAT, 148, 2, 112, 0.14)),
  one('santa', 'Santa Hat', 'fun', 'head', picture(art.SANTA_HAT, 12, -10, 285)),
  one('cowboy', 'Cowboy', 'fun', 'head', picture(art.COWBOY, 36, 40, 328)),
  {
    id: 'gentleman',
    name: 'Gentleman',
    group: 'fun',
    parts: [
      { anchor: 'chin', shapes: [picture(art.BOW_TIE, 134, 376, 132)] },
      { anchor: 'head', shapes: [picture(art.TOP_HAT, 80, -24, 240, -0.05)] },
      { anchor: 'lip', shapes: [picture(art.MOUSTACHE, 142, 275, 116)] },
    ],
  },
  one('pixel', 'Pixel Shades', 'fun', 'eyes', specs(art.PIXEL_SHADES, [0.444, 0.819, 0.46], 80)),
  one('sunset', 'Sunset Shades', 'fun', 'eyes', specs(art.SUNSET_SHADES, [0.238, 0.756, 0.49], 94)),
  one('cateye', 'Cat-Eye', 'fun', 'eyes', specs(art.CAT_EYE, [0.294, 0.706, 0.6], 82)),
  one('clown', 'Clown', 'fun', 'eyes', specs(art.CLOWN, [0.254, 0.752, 0.28], 74)),
  one('masquerade', 'Masquerade', 'fun', 'eyes', specs(art.LACE_MASK, [0.262, 0.738, 0.615], 92)),
  one('roses', 'Rose Crown', 'wedding', 'head', picture(art.ROSE_CROWN, 46, 52, 308)),
  one('tiara', 'Tiara', 'wedding', 'head', picture(art.TIARA, 100, 58, 200)),
  one('jewels', 'Jewel Crown', 'wedding', 'head', picture(art.JEWEL_CROWN, 88, 30, 224)),
]

export const filterById = (id: string) => FILTERS.find((f) => f.id === id) ?? FILTERS[0]
