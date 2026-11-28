import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { festivalGreetingSchema, type FestivalGreetingOutput } from '@weddyzone/shared'
import type { Request } from 'express'
import { AuthUser, CurrentUser, Roles } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { AuditService } from '../core/audit.service'
import { FestivalGreetingsService } from './festival-greetings.service'

/** Admin → Festival greetings: wishes shown in every studio's bell. SUPER_ADMIN only; every change is audited. */
@ApiTags('admin')
@Roles('SUPER_ADMIN')
@Throttle({ default: { limit: config().RATE_LIMIT_ADMIN_PER_MIN, ttl: 60_000 } })
@Controller('admin/festival-greetings')
export class FestivalGreetingsController {
  constructor(
    private readonly greetings: FestivalGreetingsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.greetings.list()
  }

  @Post()
  @ApiZodBody(festivalGreetingSchema)
  async create(@CurrentUser() user: AuthUser, @Req() req: Request, @Body(zod(festivalGreetingSchema)) body: FestivalGreetingOutput) {
    const g = await this.greetings.create(user.userId, body)
    await this.audit.record(user.userId, req, {
      action: 'festival.create',
      target: { type: 'festival_greeting', id: g.id },
      summary: `${body.sendNow ? 'Sent' : 'Scheduled'} festival greeting "${g.title}"${g.recipientCount !== null ? ` to ${g.recipientCount} studios` : ''}`,
    })
    return g
  }

  @Put(':id')
  @ApiZodBody(festivalGreetingSchema)
  async update(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body(zod(festivalGreetingSchema)) body: FestivalGreetingOutput) {
    const g = await this.greetings.update(id, body)
    await this.audit.record(user.userId, req, { action: 'festival.update', target: { type: 'festival_greeting', id }, summary: `${body.sendNow ? 'Sent' : 'Edited'} festival greeting "${g.title}"` })
    return g
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    const g = await this.greetings.remove(id)
    await this.audit.record(user.userId, req, { action: 'festival.cancel', target: { type: 'festival_greeting', id }, summary: `Cancelled festival greeting "${g.title}"` })
  }
}
