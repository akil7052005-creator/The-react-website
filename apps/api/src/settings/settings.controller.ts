import { Body, Controller, Get, Put } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { notificationPrefs, notificationPrefsSchema, type NotificationPrefsDto } from '@weddyzone/shared'
import { z } from 'zod'
import { StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { UsageService } from '../core/usage.service'
import { PrismaService } from '../prisma/prisma.service'

/**
 * Settings page: the in-app notification groups (all on by default). The page's other sections use
 * the APIs of the place each setting already lives (studio profile, selection defaults, reminders…).
 */
@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
  ) {}

  @Get('notifications')
  async notifications(@StudioId() studioId: string): Promise<NotificationPrefsDto> {
    const s = await this.prisma.studio.findUniqueOrThrow({ where: { id: studioId }, select: { notificationPrefs: true } })
    return notificationPrefs(s.notificationPrefs)
  }

  @Put('notifications')
  @ApiZodBody(notificationPrefsSchema)
  async saveNotifications(@StudioId() studioId: string, @Body(zod(notificationPrefsSchema)) body: z.output<typeof notificationPrefsSchema>): Promise<NotificationPrefsDto> {
    await this.usage.assertWritable(studioId)
    const s = await this.prisma.studio.update({ where: { id: studioId }, data: { notificationPrefs: body }, select: { notificationPrefs: true } })
    return notificationPrefs(s.notificationPrefs)
  }
}
