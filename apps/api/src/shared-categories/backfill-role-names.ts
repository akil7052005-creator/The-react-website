// One-time data fix, run at startup by prisma/seed-production.ts: category rows without a usable role name.
//  1. Rows whose role_name is empty (lists made before roles existed) are brought up to date by the app's own
//     upgrade.
//  2. A service sold in quotations with no role ("Drone" typed into a description) gets one: "Drone operator".
// Nothing else about any category changes. What was changed is kept in platform_settings (for undoing it).
// v2 (backfillAllRoleNames, below) does the same for every service, not only Drone ("TV" → "TV operator").

import type { Prisma, PrismaClient, StudioCategory } from '@prisma/client'
import { STUDIO_CAPTAIN_CATEGORY, studioCategoryKey, suggestRoleName } from '@weddyzone/shared'
import type { PrismaService } from '../prisma/prisma.service'
import { SharedCategoriesService, type CategoryRoleChange } from './shared-categories.service'

export const ROLE_BACKFILL_KEY = 'backfill_role_names_v1'
/** The service every new quotation starts with that has no category of its own. */
const STARTER = 'Drone'

export interface RoleBackfillChange {
  studioId: string
  categoryId: string
  action: 'filled' | 'updated' | 'created'
  from: string | null
  to: string
}

const pair = (serviceName: string) => {
  const roleName = suggestRoleName(serviceName)
  return { name: roleName, nameKey: studioCategoryKey(roleName), roleName, serviceName, serviceKey: studioCategoryKey(serviceName), isRoleOnly: false }
}

async function fixStudio(prisma: PrismaClient, studioId: string): Promise<RoleBackfillChange[]> {
  const out: RoleBackfillChange[] = []
  const list = () => prisma.studioCategory.findMany({ where: { studioId } })
  let rows: StudioCategory[] = await list()

  const empty = rows.filter((r) => !r.roleName?.trim())
  if (empty.length) {
    await prisma.studioCategory.updateMany({ where: { studioId, roleName: '' }, data: { roleName: null } })
    // list() only reads and writes categories: it needs nothing but the database.
    await new SharedCategoriesService(prisma as unknown as PrismaService, null as never).list(studioId)
    rows = await list()
    for (const r of empty) out.push({ studioId, categoryId: r.id, action: 'filled', from: null, to: rows.find((x) => x.id === r.id)?.roleName ?? r.name })
  }

  const sold = await prisma.customerQuotationItem.findMany({ where: { kind: 'description', quotation: { studioId, deletedAt: null } }, select: { label: true }, distinct: ['label'] })
  const labels = new Map(sold.map((s) => [studioCategoryKey(s.label), s.label.trim().replace(/\s+/g, ' ')]))
  const services = new Set(rows.map((r) => r.serviceKey).filter(Boolean))

  // A role-only category named like something sold in quotations is really that service.
  for (const r of rows) {
    if (r.role === 'CAPTAIN' || r.isDefault || r.serviceName || services.has(r.nameKey) || !labels.has(r.nameKey)) continue
    const next = pair(r.name)
    if (rows.some((x) => x.id !== r.id && x.nameKey === next.nameKey)) continue
    await prisma.studioCategory.update({ where: { id: r.id }, data: next })
    services.add(next.serviceKey)
    out.push({ studioId, categoryId: r.id, action: 'updated', from: r.name, to: next.roleName })
  }

  // "Drone" sold in a quotation, with no category for it at all.
  const key = studioCategoryKey(STARTER)
  rows = await list()
  if (labels.has(key) && !rows.some((r) => r.serviceKey === key)) {
    const next = pair(STARTER)
    const role = rows.find((r) => r.nameKey === next.nameKey)
    if (role && !role.serviceName) {
      await prisma.studioCategory.update({ where: { id: role.id }, data: { serviceName: next.serviceName, serviceKey: next.serviceKey, isRoleOnly: false } })
      out.push({ studioId, categoryId: role.id, action: 'updated', from: role.name, to: next.roleName })
    } else if (!role) {
      const made = await prisma.studioCategory.create({ data: { studioId, ...next } })
      out.push({ studioId, categoryId: made.id, action: 'created', from: null, to: next.roleName })
    }
  }
  return out
}

/** Runs once (the result is remembered); null when it had already run. Only studios that have a category list. */
export async function backfillRoleNames(prisma: PrismaClient): Promise<RoleBackfillChange[] | null> {
  if (await prisma.platformSetting.findUnique({ where: { key: ROLE_BACKFILL_KEY } })) return null
  const studios = await prisma.studioCategory.findMany({ distinct: ['studioId'], select: { studioId: true } })
  const changes: RoleBackfillChange[] = []
  for (const s of studios) changes.push(...(await fixStudio(prisma, s.studioId)))
  await prisma.platformSetting.create({ data: { key: ROLE_BACKFILL_KEY, value: changes as unknown as Prisma.InputJsonValue } })
  return changes
}

// ---------------------------------------------------------------- v2: every service, not only Drone

export const ROLE_BACKFILL_V2_KEY = 'backfill_role_names_v2'

const service = (prisma: PrismaClient) => new SharedCategoriesService(prisma as unknown as PrismaService, null as never)

/**
 * Rows with no role name get one. Empty or blank: the row's own name (always the role's name), else the role
 * suggested for its service; nothing else on the row changes. Not set at all (a list from before roles): the
 * list's own upgrade, as the app does on first use.
 */
async function fillBlank(prisma: PrismaClient, studioId: string): Promise<CategoryRoleChange[]> {
  const rows = await prisma.studioCategory.findMany({ where: { studioId } })
  const keep = (r: StudioCategory) => ({ name: r.name, nameKey: r.nameKey, roleName: r.roleName, serviceName: r.serviceName, serviceKey: r.serviceKey, isRoleOnly: r.isRoleOnly })
  const out: CategoryRoleChange[] = []
  for (const r of rows.filter((x) => x.roleName !== null && !x.roleName.trim())) {
    const to = r.name.trim() || suggestRoleName(r.serviceName ?? '')
    if (!to) continue
    await prisma.studioCategory.update({ where: { id: r.id }, data: { roleName: to } })
    out.push({ studioId, categoryId: r.id, action: 'filled', from: r.roleName, to, ...(r.serviceName ? { service: r.serviceName } : {}), before: keep(r) })
  }
  const unset = rows.filter((r) => r.roleName === null)
  if (unset.length) {
    await service(prisma).list(studioId)
    const after = new Map((await prisma.studioCategory.findMany({ where: { studioId } })).map((r) => [r.id, r]))
    for (const r of unset) {
      const a = after.get(r.id)
      out.push({ studioId, categoryId: r.id, action: 'filled', from: null, to: a?.roleName ?? r.name, ...(a?.serviceName ? { service: a.serviceName } : {}), before: keep(r) })
    }
  }
  return out
}

/**
 * The same fix as above for EVERY service, not only Drone (runs once): category rows with an empty role name
 * get one, and every service typed into a quotation without a category of its own gets one with its
 * suggested role ("TV" → "TV operator", "… photography" → "… photographer"). Every studio with a category list
 * or a customer quotation. What changed (with each row as it was) is kept in platform_settings for
 * undoAllRoleNames. Null when it had already run.
 */
export async function backfillAllRoleNames(prisma: PrismaClient): Promise<CategoryRoleChange[] | null> {
  if (await prisma.platformSetting.findUnique({ where: { key: ROLE_BACKFILL_V2_KEY } })) return null
  const withList = await prisma.studioCategory.findMany({ distinct: ['studioId'], select: { studioId: true } })
  const quoting = await prisma.customerQuotation.findMany({ where: { deletedAt: null }, distinct: ['studioId'], select: { studioId: true } })
  const changes: CategoryRoleChange[] = []
  for (const studioId of new Set([...withList, ...quoting].map((s) => s.studioId))) {
    changes.push(...(await fillBlank(prisma, studioId)))
    const sold = await prisma.customerQuotationItem.findMany({ where: { kind: 'description', quotation: { studioId, deletedAt: null } }, select: { label: true }, distinct: ['label'] })
    changes.push(...(await service(prisma).ensureServices(studioId, sold.map((s) => s.label))))
  }
  await prisma.platformSetting.create({ data: { key: ROLE_BACKFILL_V2_KEY, value: changes as unknown as Prisma.InputJsonValue } })
  return changes
}

export const CAPTAIN_SERVICE_CLEANUP_KEY = 'cleanup_captain_service_v1'

/**
 * Once: v2 turned "Captain" typed into a quotation's Description into a "Captain operator" category. Captain is a
 * role, not a service, so that category is removed again. Only categories v2 itself made are removed (never one
 * a studio made). Teams and quotations save names as text, so nothing saved changes. The removed rows are kept
 * in platform_settings. Null when it had already run.
 */
export async function removeCaptainServices(prisma: PrismaClient): Promise<{ studioId: string; categoryId: string; name: string }[] | null> {
  if (await prisma.platformSetting.findUnique({ where: { key: CAPTAIN_SERVICE_CLEANUP_KEY } })) return null
  const v2 = await prisma.platformSetting.findUnique({ where: { key: ROLE_BACKFILL_V2_KEY } })
  const made = ((v2?.value ?? []) as unknown as CategoryRoleChange[]).filter((c) => c.action === 'created').map((c) => c.categoryId)
  const captainKey = studioCategoryKey(STUDIO_CAPTAIN_CATEGORY)
  const rows = made.length ? await prisma.studioCategory.findMany({ where: { id: { in: made }, serviceKey: captainKey, role: null } }) : []
  if (rows.length) await prisma.studioCategory.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } })
  await prisma.platformSetting.create({ data: { key: CAPTAIN_SERVICE_CLEANUP_KEY, value: rows as unknown as Prisma.InputJsonValue } })
  return rows.map((r) => ({ studioId: r.studioId, categoryId: r.id, name: r.roleName ?? r.name }))
}

/** Puts back what backfillAllRoleNames changed (made categories removed, changed ones as they were). */
export async function undoAllRoleNames(prisma: PrismaClient): Promise<number> {
  const saved = await prisma.platformSetting.findUnique({ where: { key: ROLE_BACKFILL_V2_KEY } })
  if (!saved) return 0
  const changes = saved.value as unknown as CategoryRoleChange[]
  for (const c of [...changes].reverse()) {
    if (c.action === 'created') await prisma.studioCategory.deleteMany({ where: { id: c.categoryId, studioId: c.studioId } })
    else if (c.before) await prisma.studioCategory.updateMany({ where: { id: c.categoryId, studioId: c.studioId }, data: c.before })
  }
  await prisma.platformSetting.delete({ where: { key: ROLE_BACKFILL_V2_KEY } })
  return changes.length
}
