import { Injectable } from '@nestjs/common'
import { Prisma, type StudioCategory } from '@prisma/client'
import { STUDIO_CATEGORIES_MAX, STUDIO_CATEGORY_MESSAGES, STUDIO_DEFAULT_CATEGORIES, STUDIO_CAPTAIN_CATEGORY, studioCategoryKey, type StudioCategoryDto } from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { config } from '../config'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
const CAPTAIN = 'CAPTAIN'

/** 404 while SHARED_CATEGORIES_ENABLED is off: the app is exactly as before. */
export function assertSharedCategoriesOn() {
  if (!config().SHARED_CATEGORIES_ENABLED) throw notFound('Page')
}

const dto = (c: StudioCategory): StudioCategoryDto => ({ id: c.id, name: c.name, isDefault: c.isDefault, isCaptain: c.role === CAPTAIN })

/** Captain first, then the defaults, then the studio's own: oldest first inside each group. */
const byOrder = (a: StudioCategory, b: StudioCategory) =>
  Number(b.role === CAPTAIN) - Number(a.role === CAPTAIN) || Number(b.isDefault) - Number(a.isDefault) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)

/**
 * One list of categories per studio (SHARED_CATEGORIES_ENABLED), used by Customer quotations and Assign
 * team. Quotations and teams save the category NAME as text, so nothing here ever rewrites a saved
 * record: renaming or deleting only changes what can be picked from now on. Everything is scoped to the
 * logged-in studio.
 */
@Injectable()
export class SharedCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
  ) {}

  /** The studio's list. Made on first use (see seed); never made again, so a deleted default stays deleted. */
  async list(studioId: string): Promise<StudioCategoryDto[]> {
    if ((await this.prisma.studioCategory.count({ where: { studioId } })) === 0) await this.seed(studioId)
    const rows = await this.prisma.studioCategory.findMany({ where: { studioId } })
    return rows.sort(byOrder).map(dto)
  }

  /** The categories Assign team can give a member: all of them except Captain (which has its own row). */
  async memberCategories(studioId: string): Promise<StudioCategoryDto[]> {
    return (await this.list(studioId)).filter((c) => !c.isCaptain)
  }

  /**
   * Captain (the required role, always there), what the studio already had in Assign team (same ids, so
   * teams saved before still match), and the two defaults if they are missing. Captain can never be
   * deleted, so an empty list always means "not made yet".
   */
  private async seed(studioId: string) {
    const legacy = await this.prisma.teamCategory.findMany({ where: { studioId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { name: 'asc' }] })
    const t0 = Date.now()
    const seen = new Set<string>([studioCategoryKey(STUDIO_CAPTAIN_CATEGORY)])
    const rows: Prisma.StudioCategoryCreateManyInput[] = [{ studioId, name: STUDIO_CAPTAIN_CATEGORY, nameKey: studioCategoryKey(STUDIO_CAPTAIN_CATEGORY), isDefault: true, role: CAPTAIN, createdAt: new Date(t0) }]
    const defaultKeys = STUDIO_DEFAULT_CATEGORIES.map(studioCategoryKey)
    // The defaults keep their order (Traditional, then Candid) whatever time they were first made.
    const legacyDefaults = legacy.filter((c) => c.isDefault).sort((a, b) => defaultKeys.indexOf(a.nameKey) - defaultKeys.indexOf(b.nameKey))
    for (const c of legacyDefaults) {
      if (seen.has(c.nameKey)) continue
      seen.add(c.nameKey)
      rows.push({ id: c.id, studioId, name: c.name, nameKey: c.nameKey, isDefault: true, createdAt: new Date(t0 + 1 + Math.max(defaultKeys.indexOf(c.nameKey), 0)) })
    }
    STUDIO_DEFAULT_CATEGORIES.forEach((name, i) => {
      const key = studioCategoryKey(name)
      if (seen.has(key)) return
      seen.add(key)
      rows.push({ studioId, name, nameKey: key, isDefault: true, createdAt: new Date(t0 + 1 + i) })
    })
    for (const c of legacy.filter((x) => !x.isDefault)) {
      if (seen.has(c.nameKey)) continue
      seen.add(c.nameKey)
      rows.push({ id: c.id, studioId, name: c.name, nameKey: c.nameKey, isDefault: false, createdAt: c.createdAt })
    }
    // Two first requests at once make the same rows: the second one adds nothing.
    await this.prisma.studioCategory.createMany({ data: rows, skipDuplicates: true })
  }

  private async own(studioId: string, id: string): Promise<StudioCategory> {
    await this.list(studioId)
    const c = await this.prisma.studioCategory.findFirst({ where: { id, studioId } })
    if (!c) throw notFound('Category')
    return c
  }

  async add(studioId: string, name: string): Promise<StudioCategoryDto> {
    await this.usage.assertWritable(studioId)
    const have = await this.list(studioId)
    if (have.length >= STUDIO_CATEGORIES_MAX) throw badRequest(STUDIO_CATEGORY_MESSAGES.tooMany, { name: STUDIO_CATEGORY_MESSAGES.tooMany })
    const c = await this.prisma.studioCategory.create({ data: { studioId, name, nameKey: studioCategoryKey(name) } }).catch((e) => {
      if (isUnique(e)) throw conflict(STUDIO_CATEGORY_MESSAGES.exists, { name: STUDIO_CATEGORY_MESSAGES.exists })
      throw e
    })
    return dto(c)
  }

  /** Changes the name used from now on. Quotations and teams already saved keep the name they were saved with. */
  async rename(studioId: string, id: string, name: string): Promise<StudioCategoryDto> {
    await this.usage.assertWritable(studioId)
    const c = await this.own(studioId, id)
    if (c.role === CAPTAIN) throw conflict(STUDIO_CATEGORY_MESSAGES.captainRename, { name: STUDIO_CATEGORY_MESSAGES.captainRename })
    const updated = await this.prisma.studioCategory.update({ where: { id: c.id }, data: { name, nameKey: studioCategoryKey(name) } }).catch((e) => {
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
