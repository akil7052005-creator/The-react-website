// GSTIN: the 15-character GST registration number. Settings → Billing & tax asks for it when a studio turns tax on.
// Layout: 2-digit state code · 10-character PAN · entity number · "Z" · check character.

import { z } from 'zod'
import { INDIAN_STATES, stateName } from './states'

export const GSTIN_LENGTH = 15
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const CHECK_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Spaces and dashes taken out, capital letters: "33aaaaa0000a1z9" → "33AAAAA0000A1Z9". */
export function normalizeGstin(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase()
}

/** The 15th character, worked out from the first 14 (the GST network's check-digit rule). */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const product = CHECK_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(product / 36) + (product % 36)
  }
  return CHECK_CHARS[(36 - (sum % 36)) % 36]
}

/** The state a GSTIN is registered in (its first two digits), or null when they are not a state code. */
export function gstinStateCode(gstin: string): string | null {
  const code = gstin.slice(0, 2)
  return INDIAN_STATES.some((s) => s.code === code) ? code : null
}

/** What is wrong with a GSTIN as typed (spaces and small letters are fine), or null when it is a valid one. */
export function gstinProblem(value: string): string | null {
  const g = normalizeGstin(value)
  if (!g) return 'Enter your GSTIN'
  if (!GSTIN_PATTERN.test(g)) return `A GSTIN has ${GSTIN_LENGTH} letters and digits, like 33AAAAA0000A1Z9`
  if (!gstinStateCode(g)) return 'The first two digits of a GSTIN are the state code, and this one is not a state code'
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return 'This GSTIN does not look right. Please check the last character'
  return null
}

/** A valid GSTIN, tidied (capital letters, no spaces). */
export const gstinSchema = z
  .string({ error: 'Enter your GSTIN' })
  .transform(normalizeGstin)
  .superRefine((g, ctx) => {
    const problem = gstinProblem(g)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })

/**
 * The GSTIN must be registered in the studio's own state: that state decides CGST + SGST or IGST on every invoice,
 * and it is set in Studio details. Returns what to tell the studio, or null when they agree (or no state is set yet).
 */
export function gstinStateMismatch(gstin: string, studioStateCode: string | null | undefined): string | null {
  const registered = gstinStateCode(normalizeGstin(gstin))
  if (!registered || !studioStateCode || registered === studioStateCode) return null
  return `This GSTIN is registered in ${stateName(registered)}, but your studio's state is ${stateName(studioStateCode)}. Change your state in Studio details first, or check the GSTIN.`
}
