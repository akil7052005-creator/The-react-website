import { describe, expect, it } from 'vitest'
import { gstinCheckChar, gstinProblem, gstinSchema, gstinStateCode, gstinStateMismatch, normalizeGstin } from './gstin'
import { taxSettingsSchema } from './taxSettings'

// Real-format GSTINs published in GST guides; the last character is the check character.
const VALID = ['27AAPFU0939F1ZV', '29AAGCB7383J1Z4', '24AAACC1206D1ZM', '29AAACH7409R1ZX', '33AAAAA0000A1Z9']

describe('GSTIN', () => {
  it('accepts real GSTINs, in capitals or not, with spaces or dashes', () => {
    for (const g of VALID) expect(gstinProblem(g)).toBeNull()
    expect(gstinProblem(' 27aapfu0939f1zv ')).toBeNull()
    expect(gstinSchema.parse('27 AAPFU 0939 F1ZV')).toBe('27AAPFU0939F1ZV')
    expect(normalizeGstin('27-aapfu0939f1zv')).toBe('27AAPFU0939F1ZV')
  })

  it('its check character is worked out from the first 14', () => {
    for (const g of VALID) expect(gstinCheckChar(g.slice(0, 14))).toBe(g[14])
  })

  it('says what is wrong: empty, wrong shape, not a state, a mistyped character', () => {
    expect(gstinProblem('')).toBe('Enter your GSTIN')
    expect(gstinProblem('27AAPFU0939F1Z')).toMatch(/15 letters and digits/)
    expect(gstinProblem('ABAAPFU0939F1ZV')).toMatch(/15 letters and digits/)
    expect(gstinProblem('27AAPFU0939F1XV')).toMatch(/15 letters and digits/) // 14th character must be Z
    expect(gstinProblem('00AAPFU0939F1ZV')).toMatch(/not a state code/)
    expect(gstinProblem('27AAPFU0939F1ZW')).toMatch(/last character/)
    expect(gstinSchema.safeParse('27AAPFU0939F1ZW').success).toBe(false)
    expect(gstinSchema.safeParse(undefined).success).toBe(false)
  })

  it("its first two digits are the state it is registered in", () => {
    expect(gstinStateCode('33AAAAA0000A1Z9')).toBe('33')
    expect(gstinStateCode('27AAPFU0939F1ZV')).toBe('27')
    expect(gstinStateCode('00AAPFU0939F1ZV')).toBeNull()
  })

  it("must be the studio's own state; nothing to say when they agree or no state is set yet", () => {
    expect(gstinStateMismatch('33AAAAA0000A1Z9', '33')).toBeNull()
    expect(gstinStateMismatch('33AAAAA0000A1Z9', null)).toBeNull()
    expect(gstinStateMismatch('33aaaaa0000a1z9', '33')).toBeNull()
    expect(gstinStateMismatch('33AAAAA0000A1Z9', '29')).toBe(
      "This GSTIN is registered in Tamil Nadu, but your studio's state is Karnataka. Change your state in Studio details first, or check the GSTIN.",
    )
  })

  it('the tax settings body takes the toggle, a GSTIN, or both, never nothing', () => {
    expect(taxSettingsSchema.parse({ enabled: true, gstin: '33aaaaa0000a1z9' })).toEqual({ enabled: true, gstin: '33AAAAA0000A1Z9' })
    expect(taxSettingsSchema.parse({ gstin: '33AAAAA0000A1Z9' })).toEqual({ gstin: '33AAAAA0000A1Z9' })
    expect(taxSettingsSchema.safeParse({}).success).toBe(false)
    expect(taxSettingsSchema.safeParse({ enabled: true, gstin: 'nope' }).success).toBe(false)
  })
})
