import { describe, expect, it } from 'vitest'
import { composeNotes } from './invoiceNotes'

describe('composeNotes', () => {
  it('no method and no note saves no note', () => {
    expect(composeNotes(null)).toBeUndefined()
    expect(composeNotes(null, '   ')).toBeUndefined()
  })
  it('only a note stays exactly as typed (trimmed)', () => {
    expect(composeNotes(null, '  Thank you  ')).toBe('Thank you')
  })
  it('only a method gives one "Pay by" line', () => {
    expect(composeNotes('BANK_TRANSFER')).toBe('Pay by: Bank transfer')
  })
  it('a method and a note: the Pay by line first, then the note on the next line', () => {
    expect(composeNotes('CASH', 'Balance on delivery')).toBe('Pay by: Cash\nBalance on delivery')
  })
})
