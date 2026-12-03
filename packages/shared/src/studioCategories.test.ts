import { describe, expect, it } from 'vitest'
import {
  isBlankTeamRow,
  memberCategoryName,
  STUDIO_CATEGORY_MESSAGES,
  STUDIO_DEFAULT_CATEGORIES,
  studioCategoryKey,
  studioCategorySchema,
  teamCategoryRows,
  type StudioCategoryDto,
} from './studioCategories'

const cat = (id: string, name: string, extra: Partial<StudioCategoryDto> = {}): StudioCategoryDto => ({ id, name, isDefault: false, isCaptain: false, ...extra })

describe('studio categories', () => {
  it('starts with the two defaults (Captain is its own seeded role)', () => {
    expect(STUDIO_DEFAULT_CATEGORIES).toEqual(['Traditional photographer', 'Candid photographer'])
  })

  it('names are unique by trimmed, single-spaced, lower-case key', () => {
    expect(studioCategoryKey('  Drone   Operator ')).toBe('drone operator')
    expect(studioCategoryKey('CAPTAIN')).toBe('captain')
  })

  it('validates a category name: required, trimmed, at most 40 characters', () => {
    expect(studioCategorySchema.parse({ name: '  Drone operator  ' })).toEqual({ name: 'Drone operator' })
    expect(studioCategorySchema.parse({ name: ' Drone \t  operator ' })).toEqual({ name: 'Drone operator' })
    expect(studioCategorySchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(studioCategorySchema.safeParse({ name: 'x'.repeat(41) }).success).toBe(false)
    expect(studioCategorySchema.safeParse({}).success).toBe(false)
  })

  it('says why Captain can’t be renamed or deleted', () => {
    expect(STUDIO_CATEGORY_MESSAGES.captainDelete).toContain('Captain')
    expect(STUDIO_CATEGORY_MESSAGES.captainRename).toContain('Captain')
  })

  it('Assign team gets a row for every category except Captain, minus the ones already used', () => {
    const list = [cat('c', 'Captain', { isCaptain: true, isDefault: true }), cat('t', 'Traditional photographer'), cat('d', 'Candid photographer'), cat('x', 'Drone')]
    expect(teamCategoryRows(list).map((c) => c.name)).toEqual(['Traditional photographer', 'Candid photographer', 'Drone'])
    expect(teamCategoryRows(list, new Set(['t', 'x'])).map((c) => c.name)).toEqual(['Candid photographer'])
  })

  it('a member keeps the name saved with the category; others get the current name', () => {
    const live = new Map([
      ['t', 'Traditional'], // renamed since the team was saved
      ['d', 'Candid photographer'],
    ])
    const saved = new Map([
      ['t', 'Traditional photographer'],
      ['gone', 'Drone operator'], // deleted since
    ])
    expect(memberCategoryName('t', live, saved)).toBe('Traditional photographer')
    expect(memberCategoryName('gone', live, saved)).toBe('Drone operator')
    expect(memberCategoryName('d', live, saved)).toBe('Candid photographer')
    expect(memberCategoryName('t', live)).toBe('Traditional')
    expect(memberCategoryName('nope', live, saved)).toBeUndefined()
  })

  it('a row with no name and no phone is blank; anything typed makes it a real row', () => {
    expect(isBlankTeamRow({ name: '', phone: '' })).toBe(true)
    expect(isBlankTeamRow({ name: '  ', phone: ' - ' })).toBe(true)
    expect(isBlankTeamRow({ name: 'Suresh', phone: '' })).toBe(false)
    expect(isBlankTeamRow({ name: '', phone: '98400 11111' })).toBe(false)
  })
})
