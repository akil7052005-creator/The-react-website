import { Injectable } from '@nestjs/common'
import { Prisma, type StudioCategory } from '@prisma/client'
import {
  serviceNameForRole,
  STUDIO_CAPTAIN_CATEGORY,
  STUDIO_CATEGORIES_MAX,
  STUDIO_CATEGORY_MESSAGES,
  STUDIO_CATEGORY_NAME_MAX,
  STUDIO_DEFAULT_PAIRS,
  studioCategoryKey,
  suggestRoleName,
  type StudioCategoryDto,
  type StudioCategoryOutput,
} from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { config } from '../config'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
const CAPTAIN = 'CAPTAIN'

/** A category given a role name (or made) for a service; `before` is the row as it was, for undoing. */
export interface CategoryRoleChange {
  studioId: string
  categoryId: string
  action: 'filled' | 'updated' | 'created'
  from: string | null
  to: string
  service?: string
  before?: Pick<StudioCategory, 'name' | 'nameKey' | 'roleName' | 'serviceName' | 'serviceKey' | 'isRoleOnly'>
}

/** 404 while SHARED_CATEGORIES_ENABLED is off: the app is exactly as before. */
export function assertSharedCategoriesOn() {
  if (!config().SHARED_CATEGORIES_ENABLED) throw notFound('Page')
}

const dto = (c: StudioCategory): StudioCategoryDto => ({
  id: c.id,
  name: c.roleName ?? c.name,
  roleName: c.roleName ?? c.name,
  serviceName: c.serviceName,
  isDefault: c.isDefault,
  isRoleOnly: c.isRoleOnly ?? !c.serviceName,
  isCaptain: c.role === CAPTAIN,
})

const pairIndex = (c: StudioCategory) => {
  const i = STUDIO_DEFAULT_PAIRS.findIndex((p) => studioCategoryKey(p.roleName) === c.nameKey)
  return i < 0 ? STUDIO_DEFAULT_PAIRS.length : i
}
/** Captain first, then the defaults in their usual order, then the studio's own, oldest first. */
const byOrder = (a: StudioCategory, b: StudioCategory) =>
  Number(b.role === CAPTAIN) - Number(a.role === CAPTAIN) ||
  Number(b.isDefault) - Number(a.isDefault) ||
  (a.isDefault ? pairIndex(a) - pairIndex(b) : 0) ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  a.id.localeCompare(b.id)

/** The columns for a role and its service (if any). `name` stays the role name, as before. */
const columns = (roleName: string, serviceName: string | null) => ({
  name: roleName,
  nameKey: studioCategoryKey(roleName),
  roleName,
  serviceName,
  serviceKey: serviceName ? studioCategoryKey(serviceName) : null,
  isRoleOnly: !serviceName,
})

/**
 * One list of categories per studio (SHARED_CATEGORIES_ENABLED), used by Customer quotations (services) and
 * Assign team (roles). Quotations and teams save the NAME as text, so nothing here ever rewrites a saved
 * record: renaming or deleting only changes what can be picked from now on. Everything is scoped to the
 * logged-in studio.
 */
@Injectable()
export class SharedCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
  ) {}

  /** The studio's list. Made on first use and never made again, so a deleted default stays deleted. */
  async list(studioId: string): Promise<StudioCategoryDto[]> {
    let rows = await this.prisma.studioCategory.findMany({ where: { studioId } })
    if (!rows.length || rows.some((r) => r.roleName === null)) {
      if (rows.length) await this.upgrade(studioId, rows)
      else await this.seed(studioId)
      rows = await this.prisma.studioCategory.findMany({ where: { studioId } })
    }
    return rows.sort(byOrder).map(dto)
  }

  /**
   * Captain, the four service / role pairs, and what the studio already had in Assign team (same ids, so
   * teams saved before still match). Captain can never be deleted, so an empty list means "not made yet".
   */
  private async seed(studioId: string) {
    const legacy = await this.prisma.teamCategory.findMany({ where: { studioId }, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }] })
    const t0 = Date.now()
    const roles = new Set<string>([studioCategoryKey(STUDIO_CAPTAIN_CATEGORY)])
    const services = new Set<string>()
    const rows: Prisma.StudioCategoryCreateManyInput[] = [{ studioId, ...columns(STUDIO_CAPTAIN_CATEGORY, null), isDefault: true, role: CAPTAIN, createdAt: new Date(t0) }]
    STUDIO_DEFAULT_PAIRS.forEach((p, i) => {
      const old = legacy.find((c) => c.nameKey === studioCategoryKey(p.roleName))
      roles.add(studioCategoryKey(p.roleName))
      services.add(studioCategoryKey(p.serviceName))
      rows.push({ ...(old ? { id: old.id } : {}), studioId, ...columns(p.roleName, p.serviceName), isDefault: true, createdAt: new Date(t0 + 1 + i) })
    })
    for (const c of legacy) {
      if (roles.has(c.nameKey)) continue
      roles.add(c.nameKey)
      let service = serviceNameForRole(c.name)
      if (service && services.has(studioCategoryKey(service))) service = null
      if (service) services.add(studioCategoryKey(service))
      rows.push({ id: c.id, studioId, ...columns(c.name, service), isDefault: false, createdAt: c.createdAt })
    }
    // Two first requests at once make the same rows: the second one adds nothing.
    await this.prisma.studioCategory.createMany({ data: rows, skipDuplicates: true })
  }

  /**
   * A list made before service names existed: each category becomes a role (with its service where the name
   * says one), and the two videography pairs, new as defaults, are added. Nothing the studio deleted returns.
   */
  private async upgrade(studioId: string, rows: StudioCategory[]) {
    const services = new Set(rows.map((r) => r.serviceKey).filter((k): k is string => Boolean(k)))
    const firstTime = rows.some((r) => r.role === CAPTAIN && r.roleName === null)
    for (const r of rows.filter((x) => x.roleName === null)) {
      const pair = STUDIO_DEFAULT_PAIRS.find((p) => studioCategoryKey(p.roleName) === r.nameKey)
      let service = r.role === CAPTAIN ? null : (pair?.serviceName ?? serviceNameForRole(r.name))
      if (service && services.has(studioCategoryKey(service))) service = null
      if (service) services.add(studioCategoryKey(service))
      await this.prisma.studioCategory.updateMany({ where: { id: r.id, studioId, roleName: null }, data: columns(r.name, service) })
    }
    if (!firstTime) return
    const added = STUDIO_DEFAULT_PAIRS.filter((p) => /videography$/i.test(p.serviceName) && !services.has(studioCategoryKey(p.serviceName)))
    await this.prisma.studioCategory.createMany({ data: added.map((p) => ({ studioId, ...columns(p.roleName, p.serviceName), isDefault: true })), skipDuplicates: true })
  }

  /**
   * Services sold in quotations that have no category yet get one, with the suggested role: "TV" → "TV
   * operator", "Drone photography" → "Drone photographer". This covers a service typed into a quotation's
   * Description box instead of picked from Category, and a role added in Assign team under the service's own
   * name (it becomes that service's category). Called when a quotation is saved and when Assign team starts
   * from one, so a typed service is never left without a role. Returns what it changed.
   */
  async ensureServices(studioId: string, labels: readonly string[]): Promise<CategoryRoleChange[]> {
    const wanted = new Map<string, string>()
    for (const label of labels) {
      const name = label.trim().replace(/\s+/g, ' ')
      const key = studioCategoryKey(name)
      if (name && name.length <= STUDIO_CATEGORY_NAME_MAX && !wanted.has(key)) wanted.set(key, name)
    }
    if (!wanted.size) return []
    await this.list(studioId)
    const read = () => this.prisma.studioCategory.findMany({ where: { studioId } })
    let rows = await read()
    const out: CategoryRoleChange[] = []
    for (const [key, typed] of wanted) {
      if (rows.some((r) => r.serviceKey === key)) continue
      // Not a service: the Captain (a role with its own row in Assign team), or a role that already has its
      // service ("Candid photographer" typed instead of "Candid photography").
      if (key === studioCategoryKey(STUDIO_CAPTAIN_CATEGORY) || rows.some((r) => r.nameKey === key && (r.role === CAPTAIN || r.serviceName))) continue
      const roleKey = studioCategoryKey(suggestRoleName(typed))
      const same = rows.find((r) => r.role !== CAPTAIN && !r.serviceName && (r.nameKey === key || r.nameKey === roleKey))
      // A category named like the service keeps its own spelling ("TV", not a quotation's "tv").
      const name = same && same.nameKey === key ? (same.roleName ?? same.name) : typed
      const role = suggestRoleName(name)
      try {
        if (same) {
          // "TV" added in Assign team becomes "TV operator" for the service TV (unless that name is taken).
          const rename = same.nameKey !== roleKey && !rows.some((x) => x.id !== same.id && x.nameKey === roleKey)
          const from = same.roleName ?? same.name
          const before = { name: same.name, nameKey: same.nameKey, roleName: same.roleName, serviceName: same.serviceName, serviceKey: same.serviceKey, isRoleOnly: same.isRoleOnly }
          await this.prisma.studioCategory.update({ where: { id: same.id }, data: rename ? columns(role, name) : { serviceName: name, serviceKey: key, isRoleOnly: false } })
          out.push({ studioId, categoryId: same.id, action: 'updated', from, to: rename ? role : from, service: name, before })
        } else {
          // The role name belongs to another service's category, or the list is full: left as it is.
          if (rows.some((r) => r.nameKey === roleKey) || rows.length >= STUDIO_CATEGORIES_MAX) continue
          const made = await this.prisma.studioCategory.create({ data: { studioId, ...columns(role, name) } })
          out.push({ studioId, categoryId: made.id, action: 'created', from: null, to: role, service: name })
        }
      } catch (e) {
        if (!isUnique(e)) throw e // made at the same moment by another request
      }
      rows = await read()
    }
    return out
  }

  private async own(studioId: string, id: string): Promise<StudioCategory> {
    await this.list(studioId)
    const c = await this.prisma.studioCategory.findFirst({ where: { id, studioId } })
    if (!c) throw notFound('Category')
    return c
  }

  /** Says which of the two names is taken. */
  private async taken(studioId: string, roleName: string, serviceName: string | null, except?: string) {
    const other = except ? { id: { not: except } } : {}
    const exists = STUDIO_CATEGORY_MESSAGES.exists
    if (serviceName && (await this.prisma.studioCategory.findFirst({ where: { studioId, serviceKey: studioCategoryKey(serviceName), ...other } }))) throw conflict(exists, { serviceName: exists })
    if (await this.prisma.studioCategory.findFirst({ where: { studioId, nameKey: studioCategoryKey(roleName), ...other } })) throw conflict(exists, { name: exists })
  }

  async add(studioId: string, b: StudioCategoryOutput): Promise<StudioCategoryDto> {
    await this.usage.assertWritable(studioId)
    const have = await this.list(studioId)
    if (have.length >= STUDIO_CATEGORIES_MAX) throw badRequest(STUDIO_CATEGORY_MESSAGES.tooMany, { name: STUDIO_CATEGORY_MESSAGES.tooMany })
    await this.taken(studioId, b.roleName, b.serviceName)
    const c = await this.prisma.studioCategory.create({ data: { studioId, ...columns(b.roleName, b.serviceName) } }).catch((e) => {
      if (isUnique(e)) throw conflict(STUDIO_CATEGORY_MESSAGES.exists, { name: STUDIO_CATEGORY_MESSAGES.exists })
      throw e
    })
    return dto(c)
  }

  /**
   * Changes the names used from now on (a missing service name keeps the current one). Quotations and teams
   * already saved keep the name they were saved with.
   */
  async rename(studioId: string, id: string, b: StudioCategoryOutput): Promise<StudioCategoryDto> {
    await this.usage.assertWritable(studioId)
    const c = await this.own(studioId, id)
    if (c.role === CAPTAIN) throw conflict(STUDIO_CATEGORY_MESSAGES.captainRename, { name: STUDIO_CATEGORY_MESSAGES.captainRename })
    const service = b.serviceName ?? c.serviceName
    await this.taken(studioId, b.roleName, service, c.id)
    const updated = await this.prisma.studioCategory.update({ where: { id: c.id }, data: columns(b.roleName, service) }).catch((e) => {
      if (isUnique(e)) throw conflict(STUDIO_CATEGORY_MESSAGES.exists, { name: STUDIO_CATEGORY_MESSAGES.exists })
      throw e
    })
    return dto(updated)
  }

  /** Takes the category out of what can be picked from now on. Saved quotations and teams are not touched. */
  async remove(studioId: string, id: string): Promise<StudioCategoryDto[]> {
    await this.usage.assertWritable(studioId)
    const c = await this.own(studioId, id)
    if (c.role === CAPTAIN) throw conflict(STUDIO_CATEGORY_MESSAGES.captainDelete, { name: STUDIO_CATEGORY_MESSAGES.captainDelete })
    await this.prisma.studioCategory.deleteMany({ where: { id: c.id, studioId } })
    return this.list(studioId)
  }
}
