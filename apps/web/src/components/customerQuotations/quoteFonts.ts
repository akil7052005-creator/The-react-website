// The quotation image's fonts (Fontsource 5.3.0, SIL Open Font License: see fonts/OFL-*.txt).
// Only the subsets the image needs: Latin and Latin Extended (incl. ₹), and Tamil.

export interface QuoteFace {
  family: string
  weight: number
  style: 'normal' | 'italic'
  /** The characters this file covers (CSS unicode-range). */
  range: string
  url: string
  /** Only needed when the quotation has Tamil text. */
  tamil?: boolean
}

export const QUOTE_FACES: QuoteFace[] = [
  { family: 'Dancing Script', weight: 700, style: 'normal', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/dancing-script-latin-700-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans Tamil', weight: 400, style: 'normal', range: 'U+0964-0965,U+0B82-0BFA,U+200C-200D,U+20B9,U+25CC', url: new URL('./fonts/noto-sans-tamil-tamil-400-normal.woff2', import.meta.url).href, tamil: true },
  { family: 'Noto Sans Tamil', weight: 600, style: 'normal', range: 'U+0964-0965,U+0B82-0BFA,U+200C-200D,U+20B9,U+25CC', url: new URL('./fonts/noto-sans-tamil-tamil-600-normal.woff2', import.meta.url).href, tamil: true },
  { family: 'Noto Sans Tamil', weight: 700, style: 'normal', range: 'U+0964-0965,U+0B82-0BFA,U+200C-200D,U+20B9,U+25CC', url: new URL('./fonts/noto-sans-tamil-tamil-700-normal.woff2', import.meta.url).href, tamil: true },
  { family: 'Noto Sans', weight: 400, style: 'normal', range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: new URL('./fonts/noto-sans-latin-ext-400-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 400, style: 'normal', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/noto-sans-latin-400-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 500, style: 'normal', range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: new URL('./fonts/noto-sans-latin-ext-500-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 500, style: 'normal', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/noto-sans-latin-500-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 600, style: 'normal', range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: new URL('./fonts/noto-sans-latin-ext-600-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 600, style: 'normal', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/noto-sans-latin-600-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 700, style: 'normal', range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: new URL('./fonts/noto-sans-latin-ext-700-normal.woff2', import.meta.url).href },
  { family: 'Noto Sans', weight: 700, style: 'normal', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/noto-sans-latin-700-normal.woff2', import.meta.url).href },
  { family: 'Noto Serif', weight: 400, style: 'italic', range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: new URL('./fonts/noto-serif-latin-ext-400-italic.woff2', import.meta.url).href },
  { family: 'Noto Serif', weight: 400, style: 'italic', range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: new URL('./fonts/noto-serif-latin-400-italic.woff2', import.meta.url).href },
]
