// Shared categories (SHARED_CATEGORIES_ENABLED, off by default): one editable list of categories per
// studio, used by Customer quotations (quick-add a description) and Assign team (a row per category).
// Captain, Traditional photographer and Candid photographer are there from the start. Quotations and
// teams store the category NAME as text when they are saved, so renaming or deleting a category later
// never changes a saved record.

import { z } from 'zod'
import { TEAM_CATEGORY_NAME_MAX, teamCategoryKey } from './assignTeam'
import { requiredText } from './validators'

export const STUDIO_CAPTAIN_CATEGORY = 'Captain'
export const STUDIO_DEFAULT_CATEGORIES = ['Traditional photographer', 'Candid photographer'] as const
export const STUDIO_CATEGORY_NAME_MAX = TEAM_CATEGORY_NAME_MAX
export const STUDIO_CATEGORIES_MAX = 40

/** The key a name is unique by (per studio): trimmed, single spaces, lower case. */
export const studioCategoryKey = teamCategoryKey

/** A category name: trimmed with single spaces ("Drone   operator" is saved as "Drone operator"). */
export const studioCategorySchema = z.object({ name: requiredText('Category', STUDIO_CATEGORY_NAME_MAX).transform((v) => v.replace(/\s+/g, ' ')) })
export type StudioCategoryInput = z.input<typeof studioCategorySchema>

export interface StudioCategoryDto {
  id: string
  name: string
  /** Captain, Traditional photographer and Candid photographer start as defaults. */
  isDefault: boolean
  /** The category behind Assign team's required Captain row: it can't be renamed or deleted. */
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

/** Assign team's member rows for a category list: every category except Captain (that has its own row). */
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
