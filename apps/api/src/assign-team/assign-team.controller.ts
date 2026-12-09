import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { TEAM_MESSAGE_KINDS, TEAM_MESSAGE_LABELS, teamCategorySchema, teamReminderSchema, teamSchema, teamTemplateSchema } from '@weddyzone/shared'
import type { Request } from 'express'
import { z } from 'zod'
import { AuthUser, CurrentUser, Roles, StudioId } from '../auth/auth.decorators'
import { badRequest } from '../common/errors'
import { ApiZodBody, zod } from '../common/zod'
import { config } from '../config'
import { AuditService } from '../core/audit.service'
import { assertAssignTeamOn, AssignTeamService } from './assign-team.service'

/** "a,b,c" → up to 200 uuids. */
const idsQuery = (key: string) =>
  z.object({ [key]: z.preprocess((v) => (typeof v === 'string' && v ? v.split(',') : []), z.array(z.uuid()).max(200)) }) as z.ZodType<Record<string, string[]>>
const kindParam = z.enum(TEAM_MESSAGE_KINDS)
const bodyOnly = z.object({ body: z.string() })

function checkedTemplate(kind: string, body: unknown) {
  const k = kindParam.safeParse(kind)
  if (!k.success) throw badRequest('Unknown message')
  const r = teamTemplateSchema.safeParse({ kind: k.data, body: (body as { body?: unknown })?.body })
  if (!r.success) throw badRequest(r.error.issues[0].message, { body: r.error.issues[0].message })
  return r.data
}

/** A booking's team. 404 while ASSIGN_TEAM_ENABLED is off; another studio's booking is a 404. */
@ApiTags('reminders')
@Controller('bookings/:bookingId/team')
export class BookingTeamController {
  constructor(private readonly teams: AssignTeamService) {}

  @Get()
  get(@StudioId() studioId: string, @Param('bookingId', ParseUUIDPipe) bookingId: string) {
    assertAssignTeamOn()
    return this.teams.team(studioId, bookingId)
  }

  /** Starting member rows from the booking's linked quotation (empty without one). */
  @Get('suggestion')
  suggestion(@StudioId() studioId: string, @Param('bookingId', ParseUUIDPipe) bookingId: string) {
    assertAssignTeamOn()
    return this.teams.suggestion(studioId, bookingId)
  }

  @Post()
  @ApiZodBody(teamSchema)
  create(@StudioId() studioId: string, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body(zod(teamSchema)) body: z.output<typeof teamSchema>) {
    assertAssignTeamOn()
    return this.teams.save(studioId, bookingId, body, 'create')
  }

  @Put()
  @ApiZodBody(teamSchema)
  update(@StudioId() studioId: string, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body(zod(teamSchema)) body: z.output<typeof teamSchema>) {
    assertAssignTeamOn()
    return this.teams.save(studioId, bookingId, body, 'update')
  }

  /** Reminders → Team → Add reminder: a one-off reminder to the Captain or a member of this booking's team. */
  @Post('reminders')
  @ApiZodBody(teamReminderSchema)
  addReminder(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('bookingId', ParseUUIDPipe) bookingId: string, @Body(zod(teamReminderSchema)) body: z.output<typeof teamReminderSchema>) {
    assertAssignTeamOn()
    return this.teams.addReminder(studioId, user.userId, bookingId, body)
  }
}

@ApiTags('reminders')
@Controller('team-categories')
export class TeamCategoriesController {
  constructor(private readonly teams: AssignTeamService) {}

  @Get()
  list(@StudioId() studioId: string) {
    assertAssignTeamOn()
    return this.teams.categories(studioId)
  }

  @Post()
  @ApiZodBody(teamCategorySchema)
  create(@StudioId() studioId: string, @Body(zod(teamCategorySchema)) body: z.output<typeof teamCategorySchema>) {
    assertAssignTeamOn()
    return this.teams.addCategory(studioId, body.name)
  }
}

@ApiTags('reminders')
@Controller('team')
export class TeamController {
  constructor(private readonly teams: AssignTeamService) {}

  /** Which of these bookings have a team (the bookings table's Team column). */
  @Get('assignments')
  assignments(@StudioId() studioId: string, @Query(zod(idsQuery('ids'))) q: Record<string, string[]>) {
    assertAssignTeamOn()
    return this.teams.assignments(studioId, q.ids)
  }

  /** The next team duty of each of these staff members (Staff reminders → Upcoming duty). */
  @Get('duties')
  duties(@StudioId() studioId: string, @Query(zod(idsQuery('staffIds'))) q: Record<string, string[]>) {
    assertAssignTeamOn()
    return this.teams.duties(studioId, q.staffIds)
  }

  @Post('messages/:id/send')
  @HttpCode(200)
  send(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    assertAssignTeamOn()
    return this.teams.send(studioId, user.userId, id)
  }

  @Get('templates')
  templates(@StudioId() studioId: string) {
    assertAssignTeamOn()
    return this.teams.templates(studioId)
  }

  @Put('templates/:kind')
  saveTemplate(@StudioId() studioId: string, @Param('kind') kind: string, @Body() body: unknown) {
    assertAssignTeamOn()
    const t = checkedTemplate(kind, body)
    return this.teams.saveTemplate(studioId, t.kind, t.body)
  }

  @Delete('templates/:kind')
  resetTemplate(@StudioId() studioId: string, @Param('kind') kind: string) {
    assertAssignTeamOn()
    const k = kindParam.safeParse(kind)
    if (!k.success) throw badRequest('Unknown message')
    return this.teams.resetTemplate(studioId, k.data)
  }
}

/** Admin → Reminder templates → Team: the Wedmanage wording of the team messages. SUPER_ADMIN only; audited. */
@ApiTags('admin')
@Roles('SUPER_ADMIN')
@Throttle({ default: { limit: config().RATE_LIMIT_ADMIN_PER_MIN, ttl: 60_000 } })
@Controller('admin/team-templates')
export class AdminTeamTemplatesController {
  constructor(
    private readonly teams: AssignTeamService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    assertAssignTeamOn()
    return this.teams.adminTemplates()
  }

  @Put(':kind')
  @ApiZodBody(bodyOnly)
  async save(@CurrentUser() user: AuthUser, @Req() req: Request, @Param('kind') kind: string, @Body() body: unknown) {
    assertAssignTeamOn()
    const t = checkedTemplate(kind, body)
    const r = await this.teams.adminSaveTemplate(t.kind, t.body, user.userId)
    await this.audit.record(user.userId, req, { action: 'team_template.update', target: { type: 'platform_setting', id: 'team_message_defaults' }, summary: `Edited the “${TEAM_MESSAGE_LABELS[t.kind]}” message` })
    return r
  }
}
