import { describe, expect, it } from 'vitest'
import { taxIsOn, taxSettingsSchema } from './taxSettings'

describe('Enable tax on invoices: the default follows the GSTIN, the studio can change it', () => {
  it('a studio that never chose: ON with a GSTIN, OFF without one', () => {
    expect(taxIsOn({ gstin: '33AAACP0165G1ZT', taxEnabled: null })).toBe(true)
    expect(taxIsOn({ gstin: null, taxEnabled: null })).toBe(false)
  })

  it('a studio that chose: its choice wins when it has a GSTIN', () => {
    expect(taxIsOn({ gstin: '33AAACP0165G1ZT', taxEnabled: false })).toBe(false)
    expect(taxIsOn({ gstin: '33AAACP0165G1ZT', taxEnabled: true })).toBe(true)
  })

  it('without a GSTIN it is never ON, whatever was chosen before', () => {
    expect(taxIsOn({ gstin: null, taxEnabled: true })).toBe(false)
    expect(taxIsOn({ gstin: '', taxEnabled: true })).toBe(false)
  })

  it('the settings body is on or off', () => {
    expect(taxSettingsSchema.parse({ enabled: false })).toEqual({ enabled: false })
    expect(taxSettingsSchema.safeParse({ enabled: 'on' }).success).toBe(false)
    expect(taxSettingsSchema.safeParse({}).success).toBe(false)
  })
})
