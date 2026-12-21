import { describe, expect, it } from 'vitest'
import {
  planTeamMessages,
  renderTeamMessage,
  TEAM_CAPTAIN_ROLE,
  TEAM_DEFAULT_MESSAGES,
  teamAssignedRecipients,
  teamAssignedValues,
  teamForbiddenPlaceholders,
  teamListText,
  teamMessageValues,
  teamSchema,
  teamTemplateSchema,
} from './assignTeam'
import { dtRenderTeam } from './defaultTemplates'

const captain = { name: 'Karthik', phone: '+919840022222' }
const suresh = { name: 'Suresh', phone: '+919840033333', category: 'Traditional photographer' }
const arjun = { name: 'Arjun', phone: '+919840044444', category: 'Candid photographer' }
const values = teamMessageValues({ customerName: 'Priya', customerPhone: '+919840011111', event: 'Wedding', eventDate: '2026-12-20', studio: 'Golden Hour', captain, members: [suresh, arjun] })

describe('message content rules', () => {
  const customer = renderTeamMessage('CUSTOMER', TEAM_DEFAULT_MESSAGES.CUSTOMER, values.customer)
  const cap = renderTeamMessage('CAPTAIN', TEAM_DEFAULT_MESSAGES.CAPTAIN, values.captain)
  const member = renderTeamMessage('MEMBER', TEAM_DEFAULT_MESSAGES.MEMBER, values.member(suresh))

  it('the customer gets the captain only', () => {
    expect(customer).toBe('Hi Priya, your team for the Wedding on 20 Dec 2026 is ready! Your captain is Karthik – +91 98400 22222. Please contact them for any event-day coordination. – Golden Hour')
    for (const s of ['Suresh', 'Arjun', '98400 33333', '98400 44444']) expect(customer).not.toContain(s)
  })
  it('the captain gets the customer’s phone and the team list', () => {
    expect(cap).toBe("Hi Karthik, you're the Captain for Priya's Wedding on 20 Dec 2026. Customer: +91 98400 11111. Team: Suresh (Traditional photographer), Arjun (Candid photographer). – Golden Hour")
  })
  it('a member gets the captain’s details, never the customer’s phone', () => {
    expect(member).toBe("Hi Suresh, you're assigned as Traditional photographer for Priya's Wedding on 20 Dec 2026. Captain: Karthik – +91 98400 22222. – Golden Hour")
    expect(member).not.toContain('98400 11111')
  })
  it('a placeholder a kind may not use is never filled (and is refused when saving a template)', () => {
    expect(renderTeamMessage('CUSTOMER', 'Team: {team_list} {customer_phone}', { ...values.customer, ...values.captain })).toBe('Team: {team_list} {customer_phone}')
    expect(renderTeamMessage('MEMBER', 'Call {customer_phone}', { ...values.member(suresh), customer_phone: 'x' })).toBe('Call {customer_phone}')
    expect(teamForbiddenPlaceholders('CUSTOMER', 'Hi {name}, team {team_list}, {member_name}')).toEqual(['team_list', 'member_name'])
    expect(teamTemplateSchema.safeParse({ kind: 'MEMBER', body: 'Call {customer_phone}' }).success).toBe(false)
    expect(teamTemplateSchema.safeParse({ kind: 'CAPTAIN', body: 'Call {customer_phone}' }).success).toBe(true)
  })
  it('team list text', () => {
    expect(teamListText([])).toBe('No other members')
  })
})

describe('who gets a message', () => {
  it('first time: everyone', () => {
    expect(planTeamMessages(null, { captain, members: [suresh, arjun] })).toEqual({ customer: true, captain: true, memberPhones: [suresh.phone, arjun.phone] })
  })
  it('changing only a member: that member and the captain', () => {
    const vijay = { name: 'Vijay', phone: '+919840055555', category: 'Candid photographer' }
    expect(planTeamMessages({ captain, members: [suresh, arjun] }, { captain, members: [suresh, vijay] })).toEqual({ customer: false, captain: true, memberPhones: [vijay.phone] })
    // A new category for the same person counts as changed.
    expect(planTeamMessages({ captain, members: [suresh] }, { captain, members: [{ ...suresh, category: 'Drone' }] })).toEqual({ customer: false, captain: true, memberPhones: [suresh.phone] })
  })
  it('changing the captain: the customer and the captain; unchanged members nothing', () => {
    expect(planTeamMessages({ captain, members: [suresh] }, { captain: { name: 'Mani', phone: '+919840066666' }, members: [suresh] })).toEqual({ customer: true, captain: true, memberPhones: [] })
  })
  it('removing a member: only the captain (new list); nothing changed: nobody', () => {
    expect(planTeamMessages({ captain, members: [suresh, arjun] }, { captain, members: [suresh] })).toEqual({ customer: false, captain: true, memberPhones: [] })
    expect(planTeamMessages({ captain, members: [suresh] }, { captain, members: [suresh] })).toEqual({ customer: false, captain: false, memberPhones: [] })
  })
})

describe('"Team assigned" template: one message per new or changed person', () => {
  const vijay = { name: 'Vijay', phone: '+919840055555', category: 'Candid photographer' }
  const who = (prev: Parameters<typeof teamAssignedRecipients>[0], next: Parameters<typeof teamAssignedRecipients>[1]) => teamAssignedRecipients(prev, next).map((p) => `${p.name}:${p.role}`)
  it('first time: the Captain and every member', () => {
    expect(who(null, { captain, members: [suresh, arjun] })).toEqual(['Karthik:Captain', 'Suresh:Traditional photographer', 'Arjun:Candid photographer'])
    expect(teamAssignedRecipients(null, { captain, members: [] })[0]).toMatchObject({ captain: true, role: TEAM_CAPTAIN_ROLE })
  })
  it('edit: only the new person; unchanged and removed people get nothing', () => {
    expect(who({ captain, members: [suresh, arjun] }, { captain, members: [suresh, vijay] })).toEqual(['Vijay:Candid photographer'])
    expect(who({ captain, members: [suresh, arjun] }, { captain, members: [suresh] })).toEqual([])
    expect(who({ captain, members: [suresh] }, { captain, members: [suresh] })).toEqual([])
    // A renamed person with the same number and role is the same assignment.
    expect(who({ captain, members: [suresh] }, { captain: { ...captain, name: 'Karthik R' }, members: [suresh] })).toEqual([])
  })
  it('edit: a new role counts as changed; a new Captain gets the Captain’s message', () => {
    expect(who({ captain, members: [suresh] }, { captain, members: [{ ...suresh, category: 'Drone operator' }] })).toEqual(['Suresh:Drone operator'])
    expect(who({ captain, members: [suresh] }, { captain: { name: 'Mani', phone: '+919840066666' }, members: [suresh] })).toEqual(['Mani:Captain'])
    // A member promoted to Captain (still listed as a member too) gets the Captain's message only.
    expect(who({ captain, members: [suresh] }, { captain: { name: 'Suresh', phone: suresh.phone }, members: [suresh, { ...captain, category: 'Candid photographer' }] })).toEqual(['Suresh:Captain', 'Karthik:Candid photographer'])
  })
  it('fills the role and the customer’s name and phone for each person', () => {
    const [cap, member] = teamAssignedRecipients(null, { captain, members: [suresh] })
    const input = { customerName: 'Priya', customerPhone: '+919840011111', event: 'Wedding', eventDate: '2026-12-20', location: null, studio: 'Golden Hour', captain }
    const message = "Hi {member_name}, you've been assigned as {role} for {event} on {event_date}. Customer: {name}, contact: {phone}. – {studio}"
    expect(dtRenderTeam(message, teamAssignedValues(cap, input))).toBe("Hi Karthik, you've been assigned as Captain for Wedding on 20 Dec 2026. Customer: Priya, contact: +91 98400 11111. – Golden Hour")
    expect(dtRenderTeam(message, teamAssignedValues(member, input))).toBe("Hi Suresh, you've been assigned as Traditional photographer for Wedding on 20 Dec 2026. Customer: Priya, contact: +91 98400 11111. – Golden Hour")
    // Captain's details, an empty location, and a word that isn't a Team value.
    expect(dtRenderTeam('{captain_name} {captain_phone}|{location}|{due}', teamAssignedValues(member, input))).toBe('Karthik +91 98400 22222||{due}')
  })
})

describe('validation', () => {
  const cat = '7f5f1a52-2a49-4c5e-9d55-4a3e1f0f0a11'
  it('captain is required; phones are 10-digit Indian mobiles stored with +91', () => {
    expect(teamSchema.safeParse({ members: [] }).success).toBe(false)
    expect(teamSchema.safeParse({ captain: { name: '', phone: '98400 22222' }, members: [] }).success).toBe(false)
    expect(teamSchema.safeParse({ captain: { name: 'K', phone: '12345' }, members: [] }).success).toBe(false)
    expect(teamSchema.parse({ captain: { name: 'K', phone: '98400 22222' }, members: [] }).captain.phone).toBe('+919840022222')
  })
  it('the Captain can also be a member; two members can’t share a phone', () => {
    const captain = { name: 'K', phone: '98400 22222' }
    expect(teamSchema.safeParse({ captain, members: [{ categoryId: cat, name: 'K', phone: '+91 98400 22222' }] }).success).toBe(true)
    const r = teamSchema.safeParse({ captain, members: [{ categoryId: cat, name: 'S', phone: '98400 33333' }, { categoryId: cat, name: 'T', phone: '+91 98400 33333' }] })
    expect(r.success).toBe(false)
    expect(r.error!.issues[0]).toMatchObject({ path: ['members', 1, 'phone'], message: 'This phone is already in the team' })
  })
  it('a member with the Captain’s number gets no member message', () => {
    const next = {
      captain: { name: 'K', phone: '+919840022222' },
      members: [
        { name: 'K', phone: '+919840022222', category: 'Candid photographer' },
        { name: 'S', phone: '+919840033333', category: 'Candid photographer' },
      ],
    }
    expect(planTeamMessages(null, next)).toEqual({ customer: true, captain: true, memberPhones: ['+919840033333'] })
    expect(planTeamMessages({ captain: next.captain, members: [] }, next).memberPhones).toEqual(['+919840033333'])
  })
  it('names can’t carry placeholders', () => {
    expect(teamSchema.safeParse({ captain: { name: '{customer_phone}', phone: '98400 22222' }, members: [] }).success).toBe(false)
  })
})
