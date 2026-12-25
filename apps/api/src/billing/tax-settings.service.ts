import { Injectable } from '@nestjs/common'
import { gstinStateMismatch, taxIsOn, type TaxSettingsDto, type TaxSettingsOutput } from '@weddyzone/shared'
import { badRequest } from '../common/errors'
import { PrismaService } from '../prisma/prisma.service'

/** Settings → Billing & tax: the studio's "Enable tax on invoices" choice and its GSTIN. Everything is scoped to the logged-in studio. */
@Injectable()
export class TaxSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(studioId: string): Promise<TaxSettingsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { gstin: true, taxEnabled: true } })
    return { enabled: taxIsOn(s), gstin: s.gstin }
  }

  /**
   * `gstin` (already checked for the right shape) is saved with `enabled` in one step, so a studio with no GSTIN that
   * turns tax on gets both or neither. Turning tax on with no GSTIN, saved or sent, changes nothing.
   */
  async save(studioId: string, body: TaxSettingsOutput): Promise<TaxSettingsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { gstin: true, stateCode: true } })
    if (body.gstin) {
      const mismatch = gstinStateMismatch(body.gstin, s.stateCode)
      if (mismatch) throw badRequest(mismatch, { gstin: mismatch })
    }
    if (body.enabled && !(body.gstin ?? s.gstin)) throw badRequest('Add your GSTIN to turn tax on invoices on', { gstin: 'Enter your GSTIN to turn tax on' })
    await this.prisma.studio.update({
      where: { id: studioId },
      data: { ...(body.gstin ? { gstin: body.gstin } : {}), ...(body.enabled !== undefined ? { taxEnabled: body.enabled } : {}) },
    })
    return this.get(studioId)
  }
}
