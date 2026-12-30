import { describe, expect, it } from 'vitest'
import { composeNotes } from './invoiceNotes'

describe('composeNotes', () => {
  it('no method and no note saves no note', () => {
    expect(composeNotes([])).toBeUndefined()
    expect(composeNotes([], '   ')).toBeUndefined()
  })
  it('only a note stays exactly as typed (trimmed)', () => {
    expect(composeNotes([], '  Thank you  ')).toBe('Thank you')
  })
  it('only methods gives one "Pay by" line, in the usual order whatever order they were ticked', () => {
    expect(composeNotes(['BANK_TRANSFER', 'UPI'])).toBe('Pay by: UPI, Bank transfer')
  })
  it('methods and a note: the Pay by line first, then the note on the next line', () => {
    expect(composeNotes(['CASH'], 'Balance on delivery')).toBe('Pay by: Cash\nBalance on delivery')
  })
})
