import { Injectable } from '@nestjs/common'
import { Prisma, type ExpenseStatus } from '@prisma/client'
import {
  DEFAULT_EXPENSE_CATEGORIES,
  EXPENSE_ATTACHMENT_MAX_MB,
  EXPENSE_ATTACHMENTS_MAX,
  expenseCategoryKey,
  expenseEntryTotal,
  expenseTotals,
  toPaise,
  type ExpenseAttachmentDto,
  type ExpenseCategoryDto,
  type ExpenseCustomerDetailDto,
  type ExpenseCustomerRowDto,
  type ExpenseEntryDetailDto,
  type ExpenseEntryDto,
  type ExpenseEntryOutput,
  type ExpenseEventRef,
  type ExpenseListQuery,
  type ExpenseSummaryDto,
  type Paginated,
} from '@weddyzone/shared'
import { badRequest, conflict, notFound } from '../common/errors'
import { toDate } from '../common/util'
import { FilesService, fileUrls, type UploadedFile } from '../core/files.service'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

const MB = 1024 * 1024
const day = (d: Date) => d.toISOString().slice(0, 10)

const entryInclude = { event: { select: { id: true, title: true, date: true } }, _count: { select: { items: true } } } satisfies Prisma.ExpenseEntryInclude
type EntryRow = Prisma.ExpenseEntryGetPayload<{ include: typeof entryInclude }>

const eventRef = (e: { id: string; title: string; date: Date } | null): ExpenseEventRef | null => (e ? { id: e.id, title: e.title, date: day(e.date) } : null)

function entryDto(e: EntryRow): ExpenseEntryDto {
  return {
    id: e.id,
    customerId: e.customerId,
    event: eventRef(e.event),
    date: day(e.date),
    paymentMode: e.paymentMode,
    status: e.status,
    totalPaise: e.totalPaise,
    itemCount: e._count.items,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  }
}

/**
 * Expenses per customer and event. Every query is scoped by studioId: another studio's customer,
 * event, entry or category is "not found" (404), never shown or changed.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly usage: UsageService,
  ) {}

  // ---------------------------------------------------------------- categories

  /** The seven default categories, created the first time a studio uses Expenses. */
  async ensureDefaults(studioId: string) {
    const have = await this.prisma.expenseCategory.count({ where: { studioId, isDefault: true } })
    if (have >= DEFAULT_EXPENSE_CATEGORIES.length) return
    await this.prisma.expenseCategory.createMany({
      data: DEFAULT_EXPENSE_CATEGORIES.map((name) => ({ studioId, name, nameKey: expenseCategoryKey(name), isDefault: true })),
      skipDuplicates: true,
    })
  }

  /** Defaults first (in their usual order), then the studio's own, oldest first. */
  async categories(studioId: string): Promise<ExpenseCategoryDto[]> {
    await this.ensureDefaults(studioId)
    const rows = await this.prisma.expenseCategory.findMany({ where: { studioId }, include: { _count: { select: { items: true } } }, orderBy: { createdAt: 'asc' } })
    const rank = (r: (typeof rows)[number]) => {
      const i = (DEFAULT_EXPENSE_CATEGORIES as readonly string[]).indexOf(r.name)
      return r.isDefault ? (i < 0 ? DEFAULT_EXPENSE_CATEGORIES.length : i) : 100
    }
    return [...rows]
      .sort((a, b) => rank(a) - rank(b) || a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => ({ id: r.id, name: r.name, isDefault: r.isDefault, usedCount: r._count.items }))
  }

  private async taken(studioId: string, name: string, exceptId?: string) {
    const hit = await this.prisma.expenseCategory.findFirst({ where: { studioId, nameKey: expenseCategoryKey(name), ...(exceptId ? { id: { not: exceptId } } : {}) } })
    if (hit) throw conflict(`“${hit.name}” already exists`, { name: 'A category with this name already exists' })
  }

  async createCategory(studioId: string, rawName: string): Promise<ExpenseCategoryDto> {
    const name = rawName.trim().replace(/\s+/g, ' ')
    await this.ensureDefaults(studioId)
    await this.taken(studioId, name)
    try {
      const c = await this.prisma.expenseCategory.create({ data: { studioId, name, nameKey: expenseCategoryKey(name) } })
      return { id: c.id, name: c.name, isDefault: false, usedCount: 0 }
    } catch (e) {
      // Two saves of the same name at once: the unique index keeps one.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict(`“${name}” already exists`, { name: 'A category with this name already exists' })
      throw e
    }
  }

  private async ownCategory(studioId: string, id: string) {
    const c = await this.prisma.expenseCategory.findFirst({ where: { id, studioId }, include: { _count: { select: { items: true } } } })
    if (!c) throw notFound('Category')
    return c
  }

  async renameCategory(studioId: string, id: string, rawName: string): Promise<ExpenseCategoryDto> {
    const c = await this.ownCategory(studioId, id)
    if (c.isDefault) throw badRequest('Default categories can’t be renamed', { name: 'Default categories can’t be renamed' })
    const name = rawName.trim().replace(/\s+/g, ' ')
    await this.taken(studioId, name, id)
    const u = await this.prisma.expenseCategory.update({ where: { id }, data: { name, nameKey: expenseCategoryKey(name) } })
    return { id: u.id, name: u.name, isDefault: false, usedCount: c._count.items }
  }

  async deleteCategory(studioId: string, id: string) {
    const c = await this.ownCategory(studioId, id)
    if (c.isDefault) throw conflict('Default categories can’t be deleted')
    if (c._count.items > 0) throw conflict(`“${c.name}” is used by ${c._count.items} expense${c._count.items === 1 ? '' : 's'}, so it can’t be deleted. Rename it instead.`)
    await this.prisma.expenseCategory.delete({ where: { id } })
  }

  // ---------------------------------------------------------------- Page 1 and summary

  private entryWhere(studioId: string, q: Pick<ExpenseListQuery, 'from' | 'to'> & { search?: string }): Prisma.ExpenseEntryWhereInput {
    const digits = q.search?.replace(/\D/g, '') ?? ''
    return {
      studioId,
      deletedAt: null,
      ...(q.from || q.to ? { date: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {}),
      ...(q.search
        ? { customer: { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] } }
        : {}),
    }
  }

  /** Summary cards: totals of the entries in the date range. */
  async summary(studioId: string, q: Pick<ExpenseListQuery, 'from' | 'to'>): Promise<ExpenseSummaryDto> {
    const groups = await this.prisma.expenseEntry.groupBy({ by: ['status'], where: this.entryWhere(studioId, q), _sum: { totalPaise: true }, _count: { _all: true } })
    const t = expenseTotals(groups.map((g) => ({ status: g.status, totalPaise: g._sum.totalPaise ?? 0 })))
    return { totalPaise: t.totalPaise, paidPaise: t.paidPaise, pendingPaise: t.pendingPaise, entryCount: groups.reduce((n, g) => n + g._count._all, 0) }
  }

  /** Reports page: the same entries as the summary cards, by category (from their rows). */
  async byCategory(studioId: string, q: Pick<ExpenseListQuery, 'from' | 'to'>) {
    const items = await this.prisma.expenseItem.findMany({
      where: { entry: this.entryWhere(studioId, q) },
      select: { amountPaise: true, categoryId: true, category: { select: { name: true } }, entry: { select: { status: true } } },
    })
    const per = new Map<string, { name: string; parts: { status: ExpenseStatus; totalPaise: number }[] }>()
    for (const i of items) {
      const c = per.get(i.categoryId) ?? { name: i.category.name, parts: [] }
      c.parts.push({ status: i.entry.status, totalPaise: i.amountPaise })
      per.set(i.categoryId, c)
    }
    return [...per.values()]
      .map((c) => {
        const t = expenseTotals(c.parts)
        return { name: c.name, totalPaise: t.totalPaise, paidPaise: t.paidPaise, pendingPaise: t.pendingPaise }
      })
      .sort((a, b) => b.totalPaise - a.totalPaise || a.name.localeCompare(b.name))
  }

  /** Reports page: the same entries' totals by their date, for the trend chart. */
  async byDate(studioId: string, q: Pick<ExpenseListQuery, 'from' | 'to'>) {
    const rows = await this.prisma.expenseEntry.groupBy({ by: ['date'], where: this.entryWhere(studioId, q), _sum: { totalPaise: true } })
    return rows.map((r) => ({ date: day(r.date), totalPaise: r._sum.totalPaise ?? 0 }))
  }

  /**
   * Customers with at least one entry (in the date range), with their grand total, pending amount,
   * status and latest event. Most recent expense first. All sums come from the database.
   */
  async customers(studioId: string, q: ExpenseListQuery): Promise<Paginated<ExpenseCustomerRowDto>> {
    const groups = await this.prisma.expenseEntry.groupBy({
      by: ['customerId', 'status'],
      where: this.entryWhere(studioId, q),
      _sum: { totalPaise: true },
      _count: { _all: true },
      _max: { date: true, createdAt: true },
    })
    const per = new Map<string, { parts: { status: ExpenseStatus; totalPaise: number }[]; count: number; lastDate: number; lastCreated: number }>()
    for (const g of groups) {
      const p = per.get(g.customerId) ?? { parts: [], count: 0, lastDate: 0, lastCreated: 0 }
      p.parts.push({ status: g.status, totalPaise: g._sum.totalPaise ?? 0 })
      p.count += g._count._all
      p.lastDate = Math.max(p.lastDate, g._max.date?.getTime() ?? 0)
      p.lastCreated = Math.max(p.lastCreated, g._max.createdAt?.getTime() ?? 0)
      per.set(g.customerId, p)
    }
    const rows = [...per.entries()]
      .map(([customerId, p]) => ({ customerId, ...p, totals: expenseTotals(p.parts) }))
      .filter((r) => !q.status || r.totals.status === q.status)
      .sort((a, b) => b.lastDate - a.lastDate || b.lastCreated - a.lastCreated)
    const pageRows = rows.slice((q.page - 1) * q.limit, q.page * q.limit)
    const ids = pageRows.map((r) => r.customerId)
    const [clients, events] = await Promise.all([
      this.prisma.client.findMany({ where: { id: { in: ids }, studioId }, select: { id: true, name: true, phone: true } }),
      // The latest event of each customer, by event date.
      this.prisma.event.findMany({
        where: { clientId: { in: ids }, studioId, deletedAt: null },
        orderBy: [{ clientId: 'asc' }, { date: 'desc' }, { createdAt: 'desc' }],
        distinct: ['clientId'],
        select: { id: true, title: true, date: true, clientId: true },
      }),
    ])
    const clientOf = new Map(clients.map((c) => [c.id, c]))
    const eventOf = new Map(events.map((e) => [e.clientId, e]))
    const data: ExpenseCustomerRowDto[] = pageRows.flatMap((r) => {
      const c = clientOf.get(r.customerId)
      if (!c) return []
      return [
        {
          customer: { id: c.id, name: c.name, phone: c.phone },
          latestEvent: eventRef(eventOf.get(r.customerId) ?? null),
          status: r.totals.status ?? 'PAID',
          totalPaise: r.totals.totalPaise,
          pendingPaise: r.totals.pendingPaise,
          entryCount: r.count,
        },
      ]
    })
    return { data, meta: { page: q.page, limit: q.limit, total: rows.length } }
  }

  // ---------------------------------------------------------------- Page 2

  private async ownCustomer(studioId: string, id: string) {
    const c = await this.prisma.client.findFirst({ where: { id, studioId, deletedAt: null }, select: { id: true, name: true, phone: true } })
    if (!c) throw notFound('Customer')
    return c
  }

  /** A customer's entries, oldest first (the newest at the bottom), and the grand total from the database. */
  async customer(studioId: string, customerId: string): Promise<ExpenseCustomerDetailDto> {
    const c = await this.ownCustomer(studioId, customerId)
    const where = { studioId, customerId, deletedAt: null }
    const [entries, groups, eventCount] = await Promise.all([
      this.prisma.expenseEntry.findMany({ where, include: entryInclude, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.expenseEntry.groupBy({ by: ['status'], where, _sum: { totalPaise: true } }),
      this.prisma.event.count({ where: { studioId, clientId: customerId, deletedAt: null } }),
    ])
    return {
      customer: { ...c, eventCount },
      entries: entries.map(entryDto),
      totals: expenseTotals(groups.map((g) => ({ status: g.status, totalPaise: g._sum.totalPaise ?? 0 }))),
    }
  }

  /** The customer's events for the form's Event dropdown, newest first. */
  async customerEvents(studioId: string, customerId: string): Promise<ExpenseEventRef[]> {
    await this.ownCustomer(studioId, customerId)
    const events = await this.prisma.event.findMany({ where: { studioId, clientId: customerId, deletedAt: null }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], select: { id: true, title: true, date: true } })
    return events.map((e) => eventRef(e)!)
  }

  // ---------------------------------------------------------------- entries

  private async ownEntry(studioId: string, id: string) {
    const e = await this.prisma.expenseEntry.findFirst({ where: { id, studioId, deletedAt: null } })
    if (!e) throw notFound('Expense entry')
    return e
  }

  async entry(studioId: string, id: string): Promise<ExpenseEntryDetailDto> {
    const e = await this.prisma.expenseEntry.findFirst({
      where: { id, studioId, deletedAt: null },
      include: {
        ...entryInclude,
        customer: { select: { id: true, name: true, phone: true } },
        items: { orderBy: { position: 'asc' }, include: { category: { select: { id: true, name: true } } } },
        attachments: { orderBy: { uploadedAt: 'asc' }, include: { file: { select: { id: true, mimeType: true, deletedAt: true } } } },
      },
    })
    if (!e) throw notFound('Expense entry')
    return {
      ...entryDto(e),
      customer: e.customer,
      items: e.items.map((i) => ({ id: i.id, position: i.position, category: i.category, amountPaise: i.amountPaise, note: i.note })),
      attachments: e.attachments.filter((a) => !a.file.deletedAt).map((a) => this.attachmentDto(a)),
    }
  }

  private attachmentDto(a: { id: string; fileName: string; uploadedAt: Date; file: { id: string; mimeType: string } }): ExpenseAttachmentDto {
    return { id: a.id, fileName: a.fileName, fileUrl: fileUrls.studio(a.file.id), mimeType: a.file.mimeType, uploadedAt: a.uploadedAt.toISOString() }
  }

  /** Customer, event and every category must be this studio's (else 400 on that field). */
  private async checkRefs(studioId: string, b: ExpenseEntryOutput) {
    const customer = await this.prisma.client.findFirst({ where: { id: b.customerId, studioId, deletedAt: null }, select: { id: true } })
    if (!customer) throw badRequest('Customer not found', { customerId: 'Select one of your customers' })
    if (b.eventId) {
      const ev = await this.prisma.event.findFirst({ where: { id: b.eventId, studioId, deletedAt: null }, select: { clientId: true } })
      if (!ev) throw badRequest('Event not found', { eventId: 'Select one of this customer’s events' })
      if (ev.clientId !== b.customerId) throw badRequest('That event belongs to another customer', { eventId: 'Select one of this customer’s events' })
    }
    const ids = [...new Set(b.items.map((i) => i.categoryId))]
    const found = await this.prisma.expenseCategory.count({ where: { id: { in: ids }, studioId } })
    if (found !== ids.length) {
      const bad = b.items.findIndex((i) => !ids.includes(i.categoryId))
      throw badRequest('Choose one of your categories', { [`items.${Math.max(0, bad)}.categoryId`]: 'Choose one of your categories' })
    }
  }

  /** The rows in the order they were added, amounts in paise, and the entry total worked out here. */
  private itemsOf(b: ExpenseEntryOutput) {
    const items = b.items.map((i, position) => ({ categoryId: i.categoryId, amountPaise: toPaise(i.amount), note: i.note ?? null, position }))
    return { items, totalPaise: expenseEntryTotal(items) }
  }

  async create(studioId: string, userId: string, b: ExpenseEntryOutput): Promise<ExpenseEntryDetailDto> {
    await this.usage.assertWritable(studioId)
    await this.checkRefs(studioId, b)
    const { items, totalPaise } = this.itemsOf(b)
    // One entry and all its items, or nothing.
    const entry = await this.prisma.$transaction(async (tx) => {
      const e = await tx.expenseEntry.create({
        data: { studioId, customerId: b.customerId, eventId: b.eventId, date: toDate(b.date), paymentMode: b.paymentMode, status: b.status, totalPaise, createdById: userId },
      })
      await tx.expenseItem.createMany({ data: items.map((i) => ({ ...i, entryId: e.id })) })
      return e
    })
    return this.entry(studioId, entry.id)
  }

  /** Saves the form again: the entry's fields, and its items replaced (in the new order). */
  async update(studioId: string, id: string, b: ExpenseEntryOutput): Promise<ExpenseEntryDetailDto> {
    await this.usage.assertWritable(studioId)
    await this.ownEntry(studioId, id)
    await this.checkRefs(studioId, b)
    const { items, totalPaise } = this.itemsOf(b)
    await this.prisma.$transaction(async (tx) => {
      await tx.expenseItem.deleteMany({ where: { entryId: id } })
      await tx.expenseEntry.update({
        where: { id },
        data: { customerId: b.customerId, eventId: b.eventId, date: toDate(b.date), paymentMode: b.paymentMode, status: b.status, totalPaise },
      })
      await tx.expenseItem.createMany({ data: items.map((i) => ({ ...i, entryId: id })) })
    })
    return this.entry(studioId, id)
  }

  /** Soft delete: the entry leaves every list and total. */
  async remove(studioId: string, id: string) {
    await this.usage.assertWritable(studioId)
    await this.ownEntry(studioId, id)
    await this.prisma.expenseEntry.update({ where: { id }, data: { deletedAt: new Date() } })
  }

  // ---------------------------------------------------------------- bills and receipts

  async addAttachment(studioId: string, entryId: string, file: UploadedFile | undefined): Promise<ExpenseAttachmentDto> {
    await this.usage.assertWritable(studioId)
    await this.ownEntry(studioId, entryId)
    const count = await this.prisma.expenseAttachment.count({ where: { entryId, file: { deletedAt: null } } })
    if (count >= EXPENSE_ATTACHMENTS_MAX) throw badRequest(`At most ${EXPENSE_ATTACHMENTS_MAX} bills per entry`, { file: `At most ${EXPENSE_ATTACHMENTS_MAX} bills per entry` })
    const stored = await this.files.store(studioId, 'ATTACHMENT', file, 'file', this.prisma, {
      maxBytes: EXPENSE_ATTACHMENT_MAX_MB * MB,
      label: `an image or PDF up to ${EXPENSE_ATTACHMENT_MAX_MB} MB`,
    })
    const a = await this.prisma.expenseAttachment.create({ data: { entryId, fileId: stored.id, fileName: stored.originalName } })
    return this.attachmentDto({ ...a, file: stored })
  }

  async removeAttachment(studioId: string, entryId: string, attachmentId: string) {
    await this.usage.assertWritable(studioId)
    await this.ownEntry(studioId, entryId)
    const a = await this.prisma.expenseAttachment.findFirst({ where: { id: attachmentId, entryId } })
    if (!a) throw notFound('Bill')
    await this.prisma.expenseAttachment.delete({ where: { id: a.id } })
    await this.files.softDelete(a.fileId)
  }
}
