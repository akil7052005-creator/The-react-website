import { Injectable } from '@nestjs/common'
import type { Notification } from '@prisma/client'
import { isNotificationMuted, type NotificationDto, type NotificationType } from '@weddyzone/shared'
import { PrismaService, type Tx } from '../prisma/prisma.service'

export interface NewNotification {
  type: NotificationType
  title: string
  body: string
  link?: string
  icon?: string
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async notify(studioId: string, n: NewNotification, db: Tx | PrismaService = this.prisma) {
    // Settings → Notifications: a group the studio turned off isn't shown (all on by default).
    const studio = await db.studio.findUnique({ where: { id: studioId }, select: { notificationPrefs: true } })
    if (studio?.notificationPrefs && isNotificationMuted(studio.notificationPrefs, n.type)) return
    await db.notification.create({
      data: { studioId, type: n.type, title: n.title, body: n.body, link: n.link, icon: n.icon ?? 'bell', sentAt: new Date() },
    })
  }

  toDto(n: Notification): NotificationDto {
    return {
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      icon: n.icon,
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    }
  }
}
