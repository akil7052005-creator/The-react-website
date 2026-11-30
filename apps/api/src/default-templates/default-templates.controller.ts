import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { defaultTemplateSchema, dtOverrideSchema, dtSwitchSchema, DT_TYPE_LABELS, type DtType } from '@weddyzone/shared'
import type { Request } from 'express'
import type { z } from 'zod'
import { AuthUser, CurrentUser, Roles, StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { AuditService } from '../core/audit.service'
import { assertDefaultTemplatesOn, DefaultTemplatesService } from './default-templates.service'

/** The studio's view: Wedmanage defaults with its own changes. 404 while DEFAULT_TEMPLATES_ENABLED is off. */
@ApiTags('reminders')
@Controller('default-templates')
export class StudioDefaultTemplatesController {
  constructor(private readonly templates: DefaultTemplatesService) {}

  @Get()
  list(@StudioId() studioId: string) {
    assertDefaultTemplatesOn()
    return this.templates.studioList(studioId)
  }

  @Put(':id/override')
  @ApiZodBody(dtOverrideSchema)
  override(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(dtOverrideSchema)) body: z.output<typeof dtOverrideSchema>) {
    assertDefaultTemplatesOn()
    return this.templates.override(studioId, id, body)
  }

  @Delete(':id/override')
  reset(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertDefaultTemplatesOn()
    return this.templates.reset(studioId, id)
  }

  /** Called right after a booking is saved, so its automatic reminders show at once. */
  @Post('bookings/:id/sync')
  @HttpCode(200)
  sync(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertDefaultTemplatesOn()
    return this.templates.syncBooking(studioId, id)
  }
}

/** Admin → Reminder templates. SUPER_ADMIN only; changes are audited. */
@ApiTags('admin')
@Roles('SUPER_ADMIN')
@Throttle({ default: { limit: config().RATE_LIMIT_ADMIN_PER_MIN, ttl: 60_000 } })
@Controller('admin/default-templates')
export class AdminDefaultTemplatesController {
  constructor(
    private readonly templates: DefaultTemplatesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    assertDefaultTemplatesOn()
    return this.templates.adminList()
  }

  @Post()
  @ApiZodBody(defaultTemplateSchema)
  async create(@CurrentUser() user: AuthUser, @Req() req: Request, @Body(zod(defaultTemplateSchema)) body: z.output<typeof defaultTemplateSchema>) {
    assertDefaultTemplatesOn()
    const t = await this.templates.adminCreate(body)
    await this.audit.record(user.userId, req, { action: 'default_template.create', target: { type: 'default_template', id: t.id }, summary: `Added the ${DT_TYPE_LABELS[t.type]} template “${t.name}”` })
    return t
  }

  @Put('settings/auto-sending')
  @ApiZodBody(dtSwitchSchema)
  async autoSending(@CurrentUser() user: AuthUser, @Req() req: Request, @Body(zod(dtSwitchSchema)) body: z.output<typeof dtSwitchSchema>) {
    assertDefaultTemplatesOn()
    const r = await this.templates.setAutoSending(body.on, user.userId)
    await this.audit.record(user.userId, req, {
      action: 'default_template.auto_sending',
      target: { type: 'platform_setting', id: 'default_templates' },
      summary: body.on ? `Turned auto-sending on (${r.resumed} resumed, ${r.cancelled} cancelled)` : `Turned auto-sending off (${r.paused} paused)`,
    })
    return r
  }

  @Put(':id')
  @ApiZodBody(defaultTemplateSchema)
  async update(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body(zod(defaultTemplateSchema)) body: z.output<typeof defaultTemplateSchema>) {
    assertDefaultTemplatesOn()
    const t = await this.templates.adminUpdate(id, body)
    await this.audit.record(user.userId, req, { action: 'default_template.update', target: { type: 'default_template', id }, summary: `Edited the ${DT_TYPE_LABELS[t.type as DtType]} template “${t.name}”` })
    return t
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    assertDefaultTemplatesOn()
    const r = await this.templates.adminDelete(id)
    await this.audit.record(user.userId, req, { action: 'default_template.delete', target: { type: 'default_template', id }, summary: `Deleted a default template (${r.keptCopies} studio copies kept)` })
    return r
  }
}
