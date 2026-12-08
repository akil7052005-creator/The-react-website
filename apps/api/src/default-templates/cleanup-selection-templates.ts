// One-time data fix, run at startup by prisma/seed-production.ts: the admin's Photo selection reminder templates.
//  1. "Selection pending" and its copies with typo'd names ("2 SELECTION BENDING", "4SELCTION BENDING", …) become
//     one "Selection pending", sent Before selection (after the photos are sent, while not yet submitted).
//  2. "Selection completed" (any spelling) is sent After submission, right away.
//  3. "1 AFTER SELECTION", "2 AFTER PHOTO SELECTION", "03AFTER PHOTO SELECTION" become "After selection 1, 2, 3",
//     each N days After submission (N = the days they had; they were "before/after the event" by mistake).
//  4. "After delivery" (any spelling) is sent After delivery.
// A studio's own setting on one of these that still points at the event date is put back to the admin's timing.
// Nothing is lost: a removed copy's studio settings move to the kept "Selection pending" (when that studio had none
// there), reminders made from it keep their text and point at the kept one, and everything changed is saved in
// platform_settings (undoSelectionTemplateCleanup puts it all back).

import type { DefaultTemplate, Prisma, PrismaClient, StudioTemplateOverride } from '@prisma/client'
import { DT_SEED_FIRST_KEYS, dtIsSelectionTiming, reminderTemplateKey, type DtTiming } from '@weddyzone/shared'

export const SELECTION_CLEANUP_KEY = 'cleanup_selection_templates_v1'
const SETTINGS_KEY = 'default_templates'
/** "Selection pending" sent this many days after the photos when it had no days of its own (a nudge, not the "Photos sent" message). */
const PENDING_DAYS = 3

export interface SelectionCleanupChange {
  templateId: string
  action: 'renamed' | 'merged' | 'retimed'
  from: string
  to: string
}

interface Saved {
  changes: SelectionCleanupChange[]
  /** Every template row as it was before (removed or changed). */
  templates: DefaultTemplate[]
  /** Studio settings as they were (removed, moved or changed). */
  overrides: StudioTemplateOverride[]
  /** Reminders that pointed at a removed copy: id → that copy. */
  reminders: { id: string; defaultTemplateId: string }[]
  /** Seeds marked as already there, so an equivalent default is not added next to the admin's own. */
  seedsSkipped: string[]
}

/** Letters only, lower case, with the typos put right: "4SELCTION BENDING" → "selectionpending". */
export function selectionTemplateKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/sel[a-z]{0,3}tion/g, 'selection')
    .replace(/bending/g, 'pending')
    .replace(/del[a-z]{0,3}very/g, 'delivery')
}

const leadingNumber = (name: string) => Number(/^\s*(\d+)/.exec(name)?.[1] ?? Number.MAX_SAFE_INTEGER)
const timingText = (t: Pick<DefaultTemplate, 'timingType' | 'days'>) => `${t.timingType} ${t.days}`

/** Runs once (remembered); null when it had already run. */
export async function cleanupSelectionTemplates(prisma: PrismaClient): Promise<SelectionCleanupChange[] | null> {
  if (await prisma.platformSetting.findUnique({ where: { key: SELECTION_CLEANUP_KEY } })) return null
  const rows = await prisma.defaultTemplate.findMany({ where: { type: 'PHOTO_SELECTION' }, orderBy: { createdAt: 'asc' } })
  const group = (...keys: string[]) => rows.filter((r) => keys.includes(selectionTemplateKey(r.name)))
  const pending = group('selectionpending')
  const completed = group('selectioncompleted')
  const after = group('afterselection', 'afterphotoselection').sort((a, b) => leadingNumber(a.name) - leadingNumber(b.name) || a.createdAt.getTime() - b.createdAt.getTime())
  const delivery = group('afterdelivery')

  const saved: Saved = { changes: [], templates: [], overrides: [], reminders: [], seedsSkipped: [] }
  await prisma.$transaction(async (tx) => {
    const taken = new Set(rows.map((r) => r.nameKey))
    /** Gives a template its clean name and its selection timing; studio settings still on an event timing follow it. */
    const fix = async (t: DefaultTemplate, name: string, timingType: DtTiming, days: number) => {
      const nameKey = reminderTemplateKey(name)
      const rename = t.name !== name && (nameKey === t.nameKey || !taken.has(nameKey))
      if (!rename && t.timingType === timingType && t.days === days) return
      saved.templates.push(t)
      if (rename) {
        taken.delete(t.nameKey)
        taken.add(nameKey)
      }
      await tx.defaultTemplate.update({ where: { id: t.id }, data: { ...(rename ? { name, nameKey } : {}), timingType, days } })
      saved.changes.push({ templateId: t.id, action: rename ? 'renamed' : 'retimed', from: `${t.name} (${timingText(t)})`, to: `${rename ? name : t.name} (${timingType} ${days})` })
      const stale = await tx.studioTemplateOverride.findMany({ where: { defaultTemplateId: t.id, timingType: { not: null } } })
      for (const o of stale.filter((x) => !dtIsSelectionTiming(x.timingType as DtTiming))) {
        saved.overrides.push(o)
        await tx.studioTemplateOverride.update({ where: { id: o.id }, data: { timingType: null, days: null } })
      }
    }

    // 1. One "Selection pending": the seeded one if it is there, else the oldest; the copies are merged into it.
    if (pending.length) {
      const keep = pending.find((r) => r.seedKey === 'SELECTION_PENDING') ?? pending[0]
      for (const copy of pending.filter((r) => r.id !== keep.id)) {
        saved.templates.push(copy)
        const theirs = await tx.studioTemplateOverride.findMany({ where: { defaultTemplateId: copy.id } })
        for (const o of theirs) {
          saved.overrides.push(o)
          const has = await tx.studioTemplateOverride.findUnique({ where: { studioId_defaultTemplateId: { studioId: o.studioId, defaultTemplateId: keep.id } } })
          // The studio's own setting moves to the kept one, unless it already has one there.
          if (!has) await tx.studioTemplateOverride.update({ where: { id: o.id }, data: { defaultTemplateId: keep.id } })
        }
        // Hand-made reminders (source empty or not "auto"; an automatic one is unique per template and is left alone).
        const used = await tx.reminder.findMany({ where: { defaultTemplateId: copy.id, OR: [{ source: null }, { source: { not: 'auto' } }] }, select: { id: true } })
        for (const r of used) saved.reminders.push({ id: r.id, defaultTemplateId: copy.id })
        if (used.length) await tx.reminder.updateMany({ where: { id: { in: used.map((r) => r.id) } }, data: { defaultTemplateId: keep.id } })
        await tx.defaultTemplate.delete({ where: { id: copy.id } })
        taken.delete(copy.nameKey)
        saved.changes.push({ templateId: copy.id, action: 'merged', from: `${copy.name} (${timingText(copy)})`, to: `Selection pending (${keep.id})` })
      }
      await fix(keep, 'Selection pending', 'AFTER_SENT', keep.timingType === 'AFTER_SENT' ? keep.days : PENDING_DAYS)
    }
    // 2.–4.
    for (const t of completed) await fix(t, 'Selection completed', 'AFTER_SUBMITTED', 0)
    for (const [i, t] of after.entries()) await fix(t, `After selection ${i + 1}`, 'AFTER_SUBMITTED', t.days)
    for (const t of delivery) await fix(t, 'After delivery', 'AFTER_DELIVERED', t.days)

    // The new defaults "Selection received" and "Editing update" would sit next to the admin's own equivalents.
    const settings = await tx.platformSetting.findUnique({ where: { key: SETTINGS_KEY } })
    const skip = [...(completed.length ? ['SELECTION_RECEIVED'] : []), ...(after.length ? ['SELECTION_EDITING_UPDATE'] : [])]
    if (settings && skip.length) {
      const o = (settings.value && typeof settings.value === 'object' && !Array.isArray(settings.value) ? settings.value : {}) as Record<string, unknown>
      const seeded = new Set<string>(Array.isArray(o.seeded) ? (o.seeded as string[]) : DT_SEED_FIRST_KEYS)
      const exists = new Set((await tx.defaultTemplate.findMany({ where: { seedKey: { in: skip } }, select: { seedKey: true } })).map((r) => r.seedKey))
      saved.seedsSkipped = skip.filter((k) => !seeded.has(k) && !exists.has(k))
      if (saved.seedsSkipped.length) {
        await tx.platformSetting.update({ where: { key: SETTINGS_KEY }, data: { value: { ...o, seeded: [...seeded, ...saved.seedsSkipped] } as Prisma.InputJsonObject } })
      }
    }
    await tx.platformSetting.create({ data: { key: SELECTION_CLEANUP_KEY, value: saved as unknown as Prisma.InputJsonValue } })
  })
  return saved.changes
}

/** Puts back everything the cleanup changed (removed copies, names, timings, studio settings, reminders). */
export async function undoSelectionTemplateCleanup(prisma: PrismaClient): Promise<boolean> {
  const row = await prisma.platformSetting.findUnique({ where: { key: SELECTION_CLEANUP_KEY } })
  if (!row) return false
  const saved = row.value as unknown as Saved
  await prisma.$transaction(async (tx) => {
    // The first saved copy of a template is how it was before.
    const before = new Map<string, DefaultTemplate>()
    for (const t of saved.templates) if (!before.has(t.id)) before.set(t.id, t)
    for (const t of before.values()) {
      const data = { type: t.type, name: t.name, nameKey: t.nameKey, message: t.message, timingType: t.timingType, days: t.days, defaultTime: t.defaultTime, sendingMode: t.sendingMode, active: t.active, seedKey: t.seedKey }
      await tx.defaultTemplate.upsert({ where: { id: t.id }, update: data, create: { id: t.id, ...data, createdAt: new Date(t.createdAt) } })
    }
    const overrides = new Map<string, StudioTemplateOverride>()
    for (const o of saved.overrides) if (!overrides.has(o.id)) overrides.set(o.id, o)
    for (const o of overrides.values()) {
      const data = { studioId: o.studioId, defaultTemplateId: o.defaultTemplateId, message: o.message, timingType: o.timingType, days: o.days, defaultTime: o.defaultTime, sendingMode: o.sendingMode, active: o.active }
      await tx.studioTemplateOverride.upsert({ where: { id: o.id }, update: data, create: { id: o.id, ...data } })
    }
    for (const r of saved.reminders) await tx.reminder.updateMany({ where: { id: r.id }, data: { defaultTemplateId: r.defaultTemplateId } })
    if (saved.seedsSkipped.length) {
      const settings = await tx.platformSetting.findUnique({ where: { key: SETTINGS_KEY } })
      const o = (settings?.value ?? {}) as Record<string, unknown>
      if (settings && Array.isArray(o.seeded)) {
        await tx.platformSetting.update({ where: { key: SETTINGS_KEY }, data: { value: { ...o, seeded: (o.seeded as string[]).filter((k) => !saved.seedsSkipped.includes(k)) } as Prisma.InputJsonObject } })
      }
    }
    await tx.platformSetting.delete({ where: { key: SELECTION_CLEANUP_KEY } })
  })
  return true
}
