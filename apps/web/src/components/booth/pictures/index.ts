// The booth's ready-made pictures (public domain, see SOURCES.md): each one's address and size in pixels.

import bowTieUrl from './bow-tie.webp'
import bunnyLeftUrl from './bunny-ear-left.webp'
import bunnyRightUrl from './bunny-ear-right.webp'
import butterflyBlueUrl from './butterfly-blue.webp'
import butterflyMonarchUrl from './butterfly-monarch.webp'
import butterflyPinkUrl from './butterfly-pink.webp'
import catEyeUrl from './cat-eye-glasses.webp'
import clownUrl from './clown-glasses.webp'
import cowboyUrl from './cowboy-hat.webp'
import jewelCrownUrl from './jewel-crown.webp'
import laceMaskUrl from './lace-mask.webp'
import moustacheUrl from './moustache.webp'
import partyHatUrl from './party-hat.webp'
import pixelShadesUrl from './pixel-shades.webp'
import roseCrownUrl from './rose-crown.webp'
import santaHatUrl from './santa-hat.webp'
import sunsetShadesUrl from './sunset-shades.webp'
import tiaraUrl from './tiara.webp'
import topHatUrl from './top-hat.webp'

export type Art = [src: string, width: number, height: number]

export const BOW_TIE: Art = [bowTieUrl, 320, 176]
export const BUNNY_LEFT: Art = [bunnyLeftUrl, 185, 210]
export const BUNNY_RIGHT: Art = [bunnyRightUrl, 187, 210]
export const BUTTERFLY_BLUE: Art = [butterflyBlueUrl, 260, 235]
export const BUTTERFLY_MONARCH: Art = [butterflyMonarchUrl, 239, 260]
export const BUTTERFLY_PINK: Art = [butterflyPinkUrl, 260, 225]
export const CAT_EYE: Art = [catEyeUrl, 440, 156]
export const CLOWN: Art = [clownUrl, 440, 305]
export const COWBOY: Art = [cowboyUrl, 600, 239]
export const JEWEL_CROWN: Art = [jewelCrownUrl, 480, 330]
export const LACE_MASK: Art = [laceMaskUrl, 480, 356]
export const MOUSTACHE: Art = [moustacheUrl, 320, 75]
export const PARTY_HAT: Art = [partyHatUrl, 295, 440]
export const PIXEL_SHADES: Art = [pixelShadesUrl, 440, 71]
export const ROSE_CROWN: Art = [roseCrownUrl, 640, 329]
export const SANTA_HAT: Art = [santaHatUrl, 560, 389]
export const SUNSET_SHADES: Art = [sunsetShadesUrl, 440, 143]
export const TIARA: Art = [tiaraUrl, 440, 233]
export const TOP_HAT: Art = [topHatUrl, 500, 419]
