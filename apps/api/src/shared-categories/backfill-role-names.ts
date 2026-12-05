// One-time data fix, run at startup by prisma/seed-production.ts: category rows without a usable role name.
//  1. Rows whose role_name is empty (lists made before roles existed) are brought up to date by the app's own
//     upgrade.
//  2. A service sold in quotations with no role ("Drone" typed into a description) gets one: "Drone operator".
// Nothing else about any category changes. What was changed is kept in platform_settings (for undoing it).

import type { Prisma, PrismaClient, StudioCategory } from '@prisma/client'
import { studioCategoryKey, suggestRoleName } from '@weddyzone/shared'
import type { PrismaService } from '../prisma/prisma.service'
import { SharedCategoriesService } from './shared-categories.service'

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
