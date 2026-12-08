import { describe, expect, it } from 'vitest'
import { numberedCategories, planTeamMessages, teamMessageValues } from './assignTeam'
import {
  isBlankTeamRow,
  memberCategoryName,
  quotationServices,
  serviceNameForRole,
  STUDIO_CATEGORY_MESSAGES,
  STUDIO_DEFAULT_PAIRS,
  studioCategoryKey,
  studioCategorySchema,
  suggestRoleName,
  teamCategoryRows,
  type StudioCategoryDto,
} from './studioCategories'

const cat = (id: string, roleName: string, extra: Partial<StudioCategoryDto> = {}): StudioCategoryDto => ({
  id,
  name: roleName,
  roleName,
  serviceName: null,
  isDefault: false,
  isRoleOnly: false,
  isCaptain: false,
  ...extra,
})

describe('studio categories', () => {
  it('starts with four service / role pairs', () => {
    expect(STUDIO_DEFAULT_PAIRS.map((p) => `${p.serviceName} → ${p.roleName}`)).toEqual([
      'Traditional photography → Traditional photographer',
      'Traditional videography → Traditional videographer',
      'Candid photography → Candid photographer',
      'Candid videography → Candid videographer',
    ])
    for (const p of STUDIO_DEFAULT_PAIRS) {
      expect(suggestRoleName(p.serviceName)).toBe(p.roleName)
      expect(serviceNameForRole(p.roleName)).toBe(p.serviceName)
    }
  })

  it('suggests a role for a new service', () => {
    expect(suggestRoleName('Pre wedding photography')).toBe('Pre wedding photographer')
    expect(suggestRoleName('  Cinematic   Videography ')).toBe('Cinematic Videographer')
    expect(suggestRoleName('Photography')).toBe('Photographer')
    expect(suggestRoleName('Drone')).toBe('Drone operator')
    expect(suggestRoleName('TV')).toBe('TV operator')
    expect(suggestRoleName('Lighting')).toBe('Lighting operator')
    expect(suggestRoleName('DJ')).toBe('DJ operator')
    expect(suggestRoleName('Drone operator')).toBe('Drone operator')
    expect(suggestRoleName('  ')).toBe('')
    expect(suggestRoleName(`${'x'.repeat(40)}`)).toHaveLength(40)
    expect(serviceNameForRole('Drone operator')).toBeNull()
  })

  it('names are unique by trimmed, single-spaced, lower-case key', () => {
    expect(studioCategoryKey('  Drone   Operator ')).toBe('drone operator')
    expect(studioCategoryKey('CAPTAIN')).toBe('captain')
  })

  it('validates a new category from either form', () => {
    expect(studioCategorySchema.parse({ name: '  Drone \t  operator ' })).toEqual({ roleName: 'Drone operator', serviceName: null })
    expect(studioCategorySchema.parse({ roleName: 'LED wall operator' })).toEqual({ roleName: 'LED wall operator', serviceName: null })
    expect(studioCategorySchema.parse({ serviceName: 'Pre wedding photography' })).toEqual({ roleName: 'Pre wedding photographer', serviceName: 'Pre wedding photography' })
    expect(studioCategorySchema.parse({ serviceName: 'Drone', roleName: 'Drone pilot' })).toEqual({ roleName: 'Drone pilot', serviceName: 'Drone' })
    for (const bad of [{}, { name: '   ' }, { roleName: 'x'.repeat(41) }, { serviceName: 'x'.repeat(41), roleName: 'ok' }]) expect(studioCategorySchema.safeParse(bad).success).toBe(false)
  })

  it('a quotation lists services only: never Captain or a role-only category', () => {
    const list = [
      cat('c', 'Captain', { isCaptain: true, isRoleOnly: true }),
      cat('t', 'Traditional photographer', { serviceName: 'Traditional photography' }),
      cat('d', 'Drone operator', { isRoleOnly: true }),
    ]
    expect(quotationServices(list).map((c) => c.serviceName)).toEqual(['Traditional photography'])
  })

  it('says why Captain can’t be renamed or deleted', () => {
    expect(STUDIO_CATEGORY_MESSAGES.captainDelete).toContain('Captain')
    expect(STUDIO_CATEGORY_MESSAGES.captainRename).toContain('Captain')
  })

  it('Assign team gets a row for every category except Captain, minus the ones already used', () => {
    const list = [cat('c', 'Captain', { isCaptain: true }), cat('t', 'Traditional photographer'), cat('d', 'Candid photographer'), cat('x', 'Drone')]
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

describe('numbering repeated categories in Assign team', () => {
  it('numbers only repeated ones, in row order, and renumbers when rows change', () => {
    expect(numberedCategories(['A', 'B', 'A', null, 'A'])).toEqual(['A 1', 'B', 'A 2', null, 'A 3'])
    expect(numberedCategories(['B', 'A'])).toEqual(['B', 'A'])
  })

  const members = [
    { name: 'Suresh', phone: '+919840033333', category: 'Traditional photographer' },
    { name: 'Arjun', phone: '+919840044444', category: 'Candid photographer' },
    { name: 'Ravi', phone: '+919840055555', category: 'Traditional photographer' },
  ]
  const input = { customerName: 'Priya', customerPhone: '+919840011111', event: 'Wedding', eventDate: '2026-12-22', studio: 'Studio', captain: { name: 'Karthik', phone: '+919840022222' }, members }

  it('puts the numbers in the messages only when asked', () => {
    const v = teamMessageValues({ ...input, numbered: true })
    expect(v.captain.team_list).toBe('Traditional photographer 1: Suresh, +91 98400 33333; Candid photographer: Arjun, +91 98400 44444; Traditional photographer 2: Ravi, +91 98400 55555')
    expect(v.member(members[2]).category).toBe('Traditional photographer 2')
    expect(v.member(members[1]).category).toBe('Candid photographer')
    expect(Object.values(v.customer).join(' ')).not.toContain('Suresh')
    const off = teamMessageValues(input)
    expect(off.captain.team_list).toBe('Suresh (Traditional photographer), Arjun (Candid photographer), Ravi (Traditional photographer)')
    expect(off.member(members[0]).category).toBe('Traditional photographer')
  })

  it('a changed member number reaches the captain when the list shows numbers', () => {
    const prev = { captain: input.captain, members }
    const next = { captain: input.captain, members: [{ ...members[0], phone: '+919840099999' }, members[1], members[2]] }
    expect(planTeamMessages(prev, next).captain).toBe(false)
    expect(planTeamMessages(prev, next, true).captain).toBe(true)
  })
})
