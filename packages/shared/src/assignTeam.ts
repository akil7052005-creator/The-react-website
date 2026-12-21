// Assign team (ASSIGN_TEAM_ENABLED, off by default): a booking's Captain and team members, with
// on-the-spot WhatsApp messages to the customer (captain details only), the captain (team list and the
// customer's phone) and each member (captain details, never the customer's phone).

import { z } from 'zod'
import { formatReminderDate } from './reminders'
import { phoneSchema, requiredText } from './validators'

export const TEAM_DEFAULT_CATEGORIES = ['Traditional photographer', 'Candid photographer'] as const
export const TEAM_CATEGORY_NAME_MAX = 40
export const TEAM_NAME_MAX = 80
export const TEAM_MEMBERS_MAX = 30

/** The key a category name is unique by (per studio): trimmed, single spaces, lower case. */
export const teamCategoryKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

// ---------------------------------------------------------------- messages

export const TEAM_MESSAGE_KINDS = ['CUSTOMER', 'CAPTAIN', 'MEMBER'] as const
export type TeamMessageKind = (typeof TEAM_MESSAGE_KINDS)[number]
export const TEAM_MESSAGE_LABELS: Record<TeamMessageKind, string> = {
  CUSTOMER: 'Team assigned – customer',
  CAPTAIN: 'Duty assigned – captain',
  MEMBER: 'Duty assigned – member',
}
export const TEAM_RECIPIENT_LABELS: Record<TeamMessageKind, string> = { CUSTOMER: 'Customer', CAPTAIN: 'Captain', MEMBER: 'Team member' }

/**
 * What each message may mention. The customer's message has the captain only (never the team list or
 * another member); only the captain's message has the customer's phone.
 */
export const TEAM_PLACEHOLDERS: Record<TeamMessageKind, readonly string[]> = {
  CUSTOMER: ['name', 'event', 'event_date', 'captain_name', 'captain_phone', 'studio'],
  CAPTAIN: ['captain_name', 'customer_name', 'event', 'event_date', 'customer_phone', 'team_list', 'studio'],
  MEMBER: ['member_name', 'category', 'customer_name', 'event', 'event_date', 'captain_name', 'captain_phone', 'studio'],
}

export const TEAM_DEFAULT_MESSAGES: Record<TeamMessageKind, string> = {
  CUSTOMER:
    'Hi {name}, your team for the {event} on {event_date} is ready! Your captain is {captain_name} – {captain_phone}. Please contact them for any event-day coordination. – {studio}',
  CAPTAIN: "Hi {captain_name}, you're the Captain for {customer_name}'s {event} on {event_date}. Customer: {customer_phone}. Team: {team_list}. – {studio}",
  MEMBER: "Hi {member_name}, you're assigned as {category} for {customer_name}'s {event} on {event_date}. Captain: {captain_name} – {captain_phone}. – {studio}",
}

export const TEAM_SAMPLE_VALUES: Record<string, string> = {
  name: 'Priya',
  customer_name: 'Priya',
  event: 'Wedding',
  event_date: '22 Nov 2026',
  customer_phone: '+91 98400 11111',
  captain_name: 'Karthik',
  captain_phone: '+91 98400 22222',
  member_name: 'Suresh',
  category: 'Traditional photographer',
  team_list: 'Suresh (Traditional photographer), Arjun (Candid photographer)',
  studio: 'Your Studio',
}

const PLACEHOLDER_RE = /\{([a-z_]+)\}/g

/** Placeholders a message uses that its kind may not mention (e.g. {team_list} in the customer's message). */
export function teamForbiddenPlaceholders(kind: TeamMessageKind, body: string): string[] {
  const allowed = TEAM_PLACEHOLDERS[kind]
  const all = new Set(Object.values(TEAM_PLACEHOLDERS).flat())
  const out: string[] = []
  for (const m of body.matchAll(PLACEHOLDER_RE)) if (all.has(m[1]) && !allowed.includes(m[1]) && !out.includes(m[1])) out.push(m[1])
  return out
}

/** Fills only the kind's own placeholders (anything else stays as written, so nothing private leaks in). */
export function renderTeamMessage(kind: TeamMessageKind, body: string, values: Record<string, string>): string {
  const allowed = TEAM_PLACEHOLDERS[kind]
  return body.replace(PLACEHOLDER_RE, (whole, k: string) => (allowed.includes(k) && values[k] !== undefined ? values[k] : whole))
}

/** "+919840011111" → "+91 98400 11111". */
export function teamPhoneLabel(phone: string): string {
  const d = phone.replace(/\D/g, '').slice(-10)
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : phone
}

export interface TeamPerson {
  name: string
  phone: string
}
export interface TeamMemberPerson extends TeamPerson {
  category: string
}

/** "Suresh (Traditional photographer), Arjun (Candid photographer)", or "No other members". */
export function teamListText(members: readonly TeamMemberPerson[]): string {
  return members.length ? members.map((m) => `${m.name} (${m.category})`).join(', ') : 'No other members'
}

/**
 * Display numbers for repeated categories, in row order: ["A 1", "B", "A 2"]. A category used once has no
 * number. null entries (no category, or a blank row) are left out of the count. Nothing is stored.
 */
export function numberedCategories(names: readonly (string | null)[]): (string | null)[] {
  const total = new Map<string, number>()
  for (const n of names) if (n) total.set(n, (total.get(n) ?? 0) + 1)
  const seen = new Map<string, number>()
  return names.map((n) => {
    if (!n || total.get(n)! < 2) return n
    seen.set(n, (seen.get(n) ?? 0) + 1)
    return `${n} ${seen.get(n)}`
  })
}

/** The values for each message. */
export function teamMessageValues(input: {
  customerName: string
  customerPhone: string
  event: string
  eventDate: string
  studio: string
  captain: TeamPerson
  members: readonly TeamMemberPerson[]
  /** Shared categories: repeated categories are numbered, and the captain's list reads "Role 1: Name, Phone". */
  numbered?: boolean
}) {
  const labels = input.numbered ? numberedCategories(input.members.map((m) => m.category)) : null
  const list = labels && input.members.length ? input.members.map((m, i) => `${labels[i]}: ${m.name}, ${teamPhoneLabel(m.phone)}`).join('; ') : teamListText(input.members)
  const common = {
    event: input.event,
    event_date: formatReminderDate(input.eventDate),
    studio: input.studio,
    captain_name: input.captain.name,
    captain_phone: teamPhoneLabel(input.captain.phone),
  }
  return {
    customer: { ...common, name: input.customerName },
    captain: { ...common, customer_name: input.customerName, customer_phone: teamPhoneLabel(input.customerPhone), team_list: list },
    member: (m: TeamMemberPerson) => ({ ...common, customer_name: input.customerName, member_name: m.name, category: labels?.[input.members.indexOf(m)] ?? m.category }),
  }
}

/**
 * Who gets a message after Assign / Update. First time: everyone. Update: the customer only if the
 * captain changed; the captain if the captain or the team list changed; a member if new or in a new
 * category. Removed and unchanged members get nothing.
 */
export function planTeamMessages(
  prev: { captain: TeamPerson; members: readonly TeamMemberPerson[] } | null,
  next: { captain: TeamPerson; members: readonly TeamMemberPerson[] },
  /** The captain's list shows phone numbers (numbered list), so a changed number also needs a new message. */
  listHasPhones = false,
): { customer: boolean; captain: boolean; memberPhones: string[] } {
  // A member who is also the Captain gets the Captain's message only.
  const others = next.members.filter((m) => m.phone !== next.captain.phone)
  if (!prev) return { customer: true, captain: true, memberPhones: others.map((m) => m.phone) }
  const captainChanged = prev.captain.phone !== next.captain.phone || prev.captain.name !== next.captain.name
  const before = new Map(prev.members.map((m) => [m.phone, m]))
  const memberPhones = others.filter((m) => before.get(m.phone)?.category !== m.category).map((m) => m.phone)
  return {
    customer: captainChanged,
    captain: captainChanged || teamListText(prev.members) !== teamListText(next.members) || (listHasPhones && prev.members.map((m) => m.phone).join() !== next.members.map((m) => m.phone).join()),
    memberPhones,
  }
}

// ---------------------------------------------------------------- "Team assigned" template (Team templates)

/** The role the Captain's "Team assigned" message names. */
export const TEAM_CAPTAIN_ROLE = 'Captain'

/** Someone who gets the "Team assigned" template: their role is "Captain" or their category. */
export interface TeamAssignee extends TeamPerson {
  role: string
  captain: boolean
}

/**
 * Who gets the "Team assigned" template after Assign / Update, one message each. First time: the Captain
 * and every member. Update: only someone new to the team or whose role changed (another Captain, a member
 * in another category); unchanged and removed people get nothing. A member who is also the Captain gets
 * the Captain's message only.
 */
export function teamAssignedRecipients(
  prev: { captain: TeamPerson; members: readonly TeamMemberPerson[] } | null,
  next: { captain: TeamPerson; members: readonly TeamMemberPerson[] },
): TeamAssignee[] {
  const people = (t: { captain: TeamPerson; members: readonly TeamMemberPerson[] }): TeamAssignee[] => [
    { name: t.captain.name, phone: t.captain.phone, role: TEAM_CAPTAIN_ROLE, captain: true },
    ...t.members.filter((m) => m.phone !== t.captain.phone).map((m) => ({ name: m.name, phone: m.phone, role: m.category, captain: false })),
  ]
  const now = people(next)
  if (!prev) return now
  const before = new Map(people(prev).map((p) => [p.phone, p.role]))
  return now.filter((p) => before.get(p.phone) !== p.role)
}

/** The values a "Team assigned" message fills in for one person (the customer's name and phone included). */
export function teamAssignedValues(
  p: TeamAssignee,
  input: { customerName: string; customerPhone: string; event: string; eventDate: string; location: string | null; studio: string; captain: TeamPerson },
): Record<string, string> {
  return {
    member_name: p.name,
    role: p.role,
    event: input.event,
    event_date: formatReminderDate(input.eventDate),
    location: input.location ?? '',
    name: input.customerName,
    phone: teamPhoneLabel(input.customerPhone),
    captain_name: input.captain.name,
    captain_phone: teamPhoneLabel(input.captain.phone),
    studio: input.studio,
  }
}

// ---------------------------------------------------------------- validation

const nameSchema = requiredText('Name', TEAM_NAME_MAX).refine((v) => !/[{}]/.test(v), 'Names can’t contain { or }')
const optionalUuid = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.uuid().optional())

export const teamPersonSchema = z.object({
  name: nameSchema,
  phone: phoneSchema,
  staffId: optionalUuid,
  /** Add this person to the Staff list (only when they aren't there yet). */
  saveToStaff: z.boolean().default(false),
})

export const teamSchema = z
  .object({
    captain: teamPersonSchema,
    members: z.array(teamPersonSchema.extend({ categoryId: z.uuid({ error: 'Choose a category' }) })).max(TEAM_MEMBERS_MAX, `At most ${TEAM_MEMBERS_MAX} members`),
    notify: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    // The Captain may also be listed as a member (same number); two members may not share one.
    const seen = new Set<string>()
    v.members.forEach((m, i) => {
      if (seen.has(m.phone)) ctx.addIssue({ code: 'custom', path: ['members', i, 'phone'], message: 'This phone is already in the team' })
      else seen.add(m.phone)
    })
  })
export type TeamInput = z.input<typeof teamSchema>
export type TeamOutput = z.output<typeof teamSchema>

export const teamCategorySchema = z.object({
  name: requiredText('Category', TEAM_CATEGORY_NAME_MAX).refine((v) => teamCategoryKey(v) !== 'captain', '“Captain” is a role, not a category'),
})

export const teamTemplateSchema = z
  .object({ kind: z.enum(TEAM_MESSAGE_KINDS), body: requiredText('Message', 1000) })
  .superRefine((v, ctx) => {
    const bad = teamForbiddenPlaceholders(v.kind, v.body)
    if (bad.length) ctx.addIssue({ code: 'custom', path: ['body'], message: `This message can’t use ${bad.map((b) => `{${b}}`).join(', ')}` })
  })

// ---------------------------------------------------------------- API shapes

export interface TeamCategoryDto {
  id: string
  name: string
  isDefault: boolean
}

export interface TeamMemberDto {
  id: string
  role: 'CAPTAIN' | 'MEMBER'
  categoryId: string | null
  category: string | null
  staffId: string | null
  name: string
  phone: string
}

/** SCHEDULED and FAILED: "Team assigned" template messages only (they are reminders: Auto ones go through the scheduler). */
export type TeamMessageStatus = 'READY' | 'SENT' | 'CANCELLED' | 'SCHEDULED' | 'FAILED'
export interface TeamMessageDto {
  id: string
  kind: TeamMessageKind
  toName: string
  phone: string
  message: string
  status: TeamMessageStatus
  error: string | null
  sentAt: string | null
  createdAt: string
  /** "template": made from a Team template ("Team assigned"); a reminder, sent with /reminders/:id/send. */
  source?: 'template'
}

export interface BookingTeamDto {
  bookingId: string
  captain: TeamMemberDto
  members: TeamMemberDto[]
  updatedAt: string
  messages: TeamMessageDto[]
}

export interface TeamSaveResultDto {
  team: BookingTeamDto
  /** Messages made by this save (Ready to send). */
  newMessages: TeamMessageDto[]
  creditBalance: number
  /** Not enough WhatsApp credit for all of them: the team is saved, the messages wait. */
  notEnoughCredit: boolean
}

export interface TeamTemplateDto {
  kind: TeamMessageKind
  body: string
  /** The studio changed it (Reset brings back the default). */
  edited: boolean
  defaultBody: string
}

/** Staff page: a team duty for each staff member (the next upcoming one). */
export interface TeamDutyDto {
  staffId: string
  bookingId: string
  eventName: string
  eventDate: string
}
