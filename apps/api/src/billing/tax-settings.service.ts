import { Injectable } from '@nestjs/common'
import { taxIsOn, type TaxSettingsDto, type TaxSettingsOutput } from '@weddyzone/shared'
import { badRequest } from '../common/errors'
import { PrismaService } from '../prisma/prisma.service'

/** Settings → Billing & tax: the studio's "Enable tax on invoices" choice. Everything is scoped to the logged-in studio. */
@Injectable()
export class TaxSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(studioId: string): Promise<TaxSettingsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { gstin: true, taxEnabled: true } })
    return { enabled: taxIsOn(s), gstin: s.gstin }
  }

  async save(studioId: string, body: TaxSettingsOutput): Promise<TaxSettingsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { gstin: true } })
    if (body.enabled && !s.gstin) throw badRequest('Add your GSTIN to turn tax on invoices on', { gstin: 'Enter your GSTIN to turn tax on' })
    await this.prisma.studio.update({ where: { id: studioId }, data: { taxEnabled: body.enabled } })
    return this.get(studioId)
  }
}
