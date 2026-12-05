// Shared categories (SHARED_CATEGORIES_ENABLED, off by default): one editable list per studio, used by
// Customer quotations and Assign team. A category is a pair: the service sold ("Traditional photography",
// shown in a quotation) and the role that does it ("Traditional photographer", shown in Assign team).
// Captain is a role with no service. Quotations store the service NAME and teams the role NAME as text
// when they are saved, so renaming or deleting a category later never changes a saved record.

import { z } from 'zod'
import { TEAM_CATEGORY_NAME_MAX, teamCategoryKey } from './assignTeam'

export const STUDIO_CAPTAIN_CATEGORY = 'Captain'
/** The pairs every studio starts with. */
export const STUDIO_DEFAULT_PAIRS = [
  { serviceName: 'Traditional photography', roleName: 'Traditional photographer' },
  { serviceName: 'Traditional videography', roleName: 'Traditional videographer' },
  { serviceName: 'Candid photography', roleName: 'Candid photographer' },
  { serviceName: 'Candid videography', roleName: 'Candid videographer' },
] as const
export const STUDIO_CATEGORY_NAME_MAX = TEAM_CATEGORY_NAME_MAX
export const STUDIO_CATEGORIES_MAX = 40

/** The key a name is unique by (per studio): trimmed, single spaces, lower case. */
export const studioCategoryKey = teamCategoryKey

const matchCase = (from: string, to: string) => (from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to)

/** The role suggested for a new service: photography → photographer, videography → videographer, else "… operator". */
export function suggestRoleName(serviceName: string): string {
  const s = serviceName.trim().replace(/\s+/g, ' ')
  if (!s) return ''
  const swapped = s.replace(/photography|videography/gi, (m) => matchCase(m, `${m.slice(0, -1).toLowerCase()}er`))
  if (swapped !== s || /\boperator$/i.test(s)) return swapped.slice(0, STUDIO_CATEGORY_NAME_MAX)
  const suffix = ' operator'
  return `${s.slice(0, STUDIO_CATEGORY_NAME_MAX - suffix.length).trim()}${suffix}`
}

/** The service a role made earlier belongs to ("… photographer" → "… photography"), or null. */
export function serviceNameForRole(roleName: string): string | null {
  const out = roleName.replace(/(photograph|videograph)er$/i, '$1y')
  return out === roleName ? null : out
}

/** A name: trimmed with single spaces ("Drone   operator" is saved as "Drone operator"). */
const nameField = (label: string) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v),
    z.string({ error: `${label} is required` }).min(1, `${label} is required`).max(STUDIO_CATEGORY_NAME_MAX, `${label} is too long (at most ${STUDIO_CATEGORY_NAME_MAX} characters)`),
  )

/**
 * New category. From a quotation: serviceName (and its role, suggested when left out). From Assign team:
 * roleName only. `name` is the older spelling of roleName.
 */
export const studioCategorySchema = z
  .object({
    name: z.string().optional(),
    roleName: z.string().optional(),
    serviceName: z.string().nullish(),
  })
  .transform((v, ctx) => {
    const service = v.serviceName?.trim() ? nameField('Service name').safeParse(v.serviceName) : null
    const roleInput = v.roleName ?? v.name ?? (service?.success ? suggestRoleName(service.data) : '')
    const role = nameField('Category').safeParse(roleInput)
    if (service && !service.success) ctx.addIssue({ code: 'custom', path: ['serviceName'], message: service.error.issues[0].message })
    if (!role.success) ctx.addIssue({ code: 'custom', path: ['name'], message: role.error.issues[0].message })
    if (!role.success || (service && !service.success)) return z.NEVER
    return { roleName: role.data, serviceName: service?.success ? service.data : null }
  })
export type StudioCategoryInput = z.input<typeof studioCategorySchema>
export type StudioCategoryOutput = z.output<typeof studioCategorySchema>

export interface StudioCategoryDto {
  id: string
  /** Same as roleName (what Assign team shows). */
  name: string
  roleName: string
  /** What a quotation shows; null for a role that sells no service (Captain, roles added in Assign team). */
  serviceName: string | null
  isDefault: boolean
  isRoleOnly: boolean
  /** The required role: it can't be renamed or deleted. */
  isCaptain: boolean
}

export const STUDIO_CATEGORY_MESSAGES = {
  captainRename: 'Captain is the required role in Assign team, so it can’t be renamed.',
  captainDelete: 'Captain is the required role in Assign team, so it can’t be deleted.',
  exists: 'This category already exists',
  tooMany: `You can have at most ${STUDIO_CATEGORIES_MAX} categories`,
} as const

/** What a saved quotation or team says about deleting: shown beside the Delete button. */
export const STUDIO_CATEGORY_DELETE_NOTE = 'Quotations and teams you already saved keep this name.'

/** The services a quotation can pick: never a role-only category (so never Captain). */
export function quotationServices<T extends { serviceName: string | null; isRoleOnly: boolean }>(categories: readonly T[]): (T & { serviceName: string })[] {
  return categories.filter((c): c is T & { serviceName: string } => !c.isRoleOnly && Boolean(c.serviceName))
}

/**
 * Assign team's starting member rows from a linked quotation: one row per unit of each description's
 * quantity, with the role paired to that service ('' when the service has no pair).
 */
export function teamRowsFromQuotation(
  items: readonly { label: string; quantity: number | null }[],
  categories: readonly { id: string; serviceName: string | null; isRoleOnly: boolean }[],
  max: number,
): { categoryId: string }[] {
  const byService = new Map(quotationServices(categories).map((c) => [studioCategoryKey(c.serviceName), c.id]))
  const rows = items.flatMap((item) => Array.from({ length: Math.max(1, item.quantity ?? 1) }, () => ({ categoryId: byService.get(studioCategoryKey(item.label)) ?? '' })))
  return rows.slice(0, max)
}

/** Assign team's pre-filled member rows: every category except Captain (that has its own row). */
export function teamCategoryRows<T extends { id: string; isCaptain: boolean }>(categories: readonly T[], usedIds: ReadonlySet<string> = new Set()): T[] {
  return categories.filter((c) => !c.isCaptain && !usedIds.has(c.id))
}

/**
 * The name saved with a team member: a member who keeps a category the saved team already has keeps the
 * name saved with it (even if the category was renamed or deleted since); anyone else gets the category's
 * current name. Undefined = not one of the studio's categories.
 */
export function memberCategoryName(categoryId: string, live: ReadonlyMap<string, string>, saved: ReadonlyMap<string, string> = new Map()): string | undefined {
  return saved.get(categoryId) ?? live.get(categoryId)
}

/** A row nobody filled in (name and phone empty): Assign team skips it instead of asking for them. */
export function isBlankTeamRow(p: { name: string; phone: string }): boolean {
  return p.name.trim() === '' && p.phone.replace(/\D/g, '') === ''
}
