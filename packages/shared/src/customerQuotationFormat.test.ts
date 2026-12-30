import { describe, expect, it } from 'vitest'
import { CQ_COLOUR_THEMES, CQ_DEFAULT_FORMAT, CQ_LABEL_KEYS, cqContrast, cqFormatBodySchema, cqFormatOf, cqFormatSchema, cqIsDefaultFormat } from './customerQuotationFormat'

describe('quotation format (template) settings', () => {
  it('an empty config is the built-in design: nothing changed', () => {
    expect(CQ_DEFAULT_FORMAT).toEqual({ colours: {}, order: ['title', 'details', 'table', 'bottom'], hidden: [], headerAlign: 'left', showThanks: true, showQuantity: true, showGstNote: true, labels: {} })
    expect(cqIsDefaultFormat({})).toBe(true)
    expect(cqIsDefaultFormat(undefined)).toBe(true)
    expect(cqIsDefaultFormat(null)).toBe(true)
  })

  it('any real change is not the default', () => {
    for (const c of [{ colours: { brand: '#112233' } }, { order: ['details', 'title', 'table', 'bottom'] }, { hidden: ['footer'] }, { headerAlign: 'center' }, { showThanks: false }, { labels: { total: 'Package price' } }]) expect(cqIsDefaultFormat(c)).toBe(false)
  })

  it('colours: #RRGGBB only, stored in capitals, empty means the original colour', () => {
    expect(cqFormatSchema.parse({ colours: { brand: '#0b6b4f', accent: '' } }).colours).toEqual({ brand: '#0B6B4F' })
    for (const bad of ['red', '#12345', '#GGGGGG', 'rgb(1,2,3)', '#0B6B4F;background:url(x)']) expect(cqFormatSchema.safeParse({ colours: { brand: bad } }).success).toBe(false)
  })

  it('order must hold every middle section exactly once', () => {
    expect(cqFormatSchema.safeParse({ order: ['bottom', 'table', 'details', 'title'] }).success).toBe(true)
    expect(cqFormatSchema.safeParse({ order: ['title', 'details', 'table'] }).success).toBe(false)
    expect(cqFormatSchema.safeParse({ order: ['title', 'title', 'table', 'bottom'] }).success).toBe(false)
    expect(cqFormatSchema.safeParse({ order: ['title', 'details', 'table', 'footer'] }).success).toBe(false)
  })

  it('only the header, title, details and footer can be hidden (descriptions and Total always show)', () => {
    expect(cqFormatSchema.parse({ hidden: ['footer', 'title', 'footer'] }).hidden).toEqual(['title', 'footer'])
    expect(cqFormatSchema.safeParse({ hidden: ['table'] }).success).toBe(false)
    expect(cqFormatSchema.safeParse({ hidden: ['bottom'] }).success).toBe(false)
  })

  it('headings: trimmed and tidied, empty = original wording, 40 characters at most', () => {
    expect(cqFormatSchema.parse({ labels: { items: '  What you get \n now ', total: '   ' } }).labels).toEqual({ items: 'What you get now' })
    expect(cqFormatSchema.safeParse({ labels: { items: 'x'.repeat(41) } }).success).toBe(false)
    expect(cqFormatSchema.safeParse({ labels: { items: 'x'.repeat(40) } }).success).toBe(true)
    expect(CQ_LABEL_KEYS).toEqual(expect.arrayContaining(['quotation', 'description', 'items', 'total', 'thanks']))
  })

  it('unknown settings are dropped, and a config that cannot be read falls back to the built-in design', () => {
    expect(cqFormatSchema.parse({ colours: { brand: '#112233', evil: 'x' }, script: '<script>' })).not.toHaveProperty('script')
    expect(cqFormatOf({ order: 'nope' })).toEqual(CQ_DEFAULT_FORMAT)
    expect(cqFormatOf('garbage')).toEqual(CQ_DEFAULT_FORMAT)
  })

  it('a template has a name (1 to 40 characters)', () => {
    expect(cqFormatBodySchema.parse({ name: '  Wedding   gold ', config: {} }).name).toBe('Wedding gold')
    expect(cqFormatBodySchema.safeParse({ name: '  ', config: {} }).success).toBe(false)
    expect(cqFormatBodySchema.safeParse({ name: 'x'.repeat(41), config: {} }).success).toBe(false)
    expect(cqFormatBodySchema.safeParse({ config: {} }).success).toBe(false)
  })

  it('contrast: black on white is 21, a colour with itself is 1; every ready-made theme is readable with white text', () => {
    expect(cqContrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0)
    expect(cqContrast('#336699', '#336699')).toBeCloseTo(1, 5)
    for (const t of CQ_COLOUR_THEMES) expect(cqContrast(t.colours.brand!, '#FFFFFF'), t.name).toBeGreaterThanOrEqual(4.5)
  })
})
