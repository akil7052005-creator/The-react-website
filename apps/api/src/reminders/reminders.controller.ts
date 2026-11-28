import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import {
  bookingListQuerySchema,
  bookingPaymentSchema,
  bookingSchema,
  customerReminderSchema,
  REMINDER_AUDIENCES,
  reminderSettingsSchema,
  reminderTemplateSchema,
  reminderTemplateUpdateSchema,
  reminderUpdateSchema,
  selectionReminderSchema,
  staffListQuerySchema,
  staffReminderSchema,
  staffSchema,
  type BookingListQuery,
  type StaffListQuery,
} from '@weddyzone/shared'
import { z } from 'zod'
import { AuthUser, CurrentUser, StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { RemindersService } from './reminders.service'

const audienceQuery = z.object({ audience: z.preprocess((v) => (v === '' ? undefined : v), z.enum(REMINDER_AUDIENCES).optional()) })

// Everything below is for the logged-in studio only: another studio's records are a 404.

@ApiTags('reminders')
@Controller('reminder-templates')
export class ReminderTemplatesController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(audienceQuery)) q: z.output<typeof audienceQuery>) {
    return this.reminders.templates(studioId, q.audience)
  }

  @Post()
  @ApiZodBody(reminderTemplateSchema)
  create(@StudioId() studioId: string, @Body(zod(reminderTemplateSchema)) body: z.output<typeof reminderTemplateSchema>) {
    return this.reminders.createTemplate(studioId, body)
  }

  @Patch(':id')
  @ApiZodBody(reminderTemplateUpdateSchema)
  update(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(reminderTemplateUpdateSchema)) body: z.output<typeof reminderTemplateUpdateSchema>) {
    return this.reminders.updateTemplate(studioId, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.reminders.deleteTemplate(studioId, id)
  }
}

@ApiTags('reminders')
@Controller('bookings')
export class BookingsController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(bookingListQuerySchema)) q: BookingListQuery) {
    return this.reminders.bookings(studioId, q)
  }

  /** For the staff reminder's Event picker. */
  @Get('options')
  options(@StudioId() studioId: string) {
    return this.reminders.bookingOptions(studioId)
  }

  @Get(':id')
  one(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.bookingDetail(studioId, id)
  }

  @Post()
  @ApiZodBody(bookingSchema)
  create(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Body(zod(bookingSchema)) body: z.output<typeof bookingSchema>) {
    return this.reminders.createBooking(studioId, user.userId, body)
  }

  @Patch(':id')
  @ApiZodBody(bookingSchema)
  update(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(zod(bookingSchema)) body: z.output<typeof bookingSchema>) {
    return this.reminders.updateBooking(studioId, user.userId, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.reminders.deleteBooking(studioId, id)
  }

  @Post(':id/payments')
  @ApiZodBody(bookingPaymentSchema)
  pay(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(zod(bookingPaymentSchema)) body: z.output<typeof bookingPaymentSchema>) {
    return this.reminders.recordPayment(studioId, user.userId, id, body)
  }

  @Get(':id/reminders')
  reminderList(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.bookingReminders(studioId, id)
  }

  @Post(':id/reminders')
  @ApiZodBody(customerReminderSchema)
  addReminder(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(zod(customerReminderSchema)) body: z.output<typeof customerReminderSchema>) {
    return this.reminders.createBookingReminder(studioId, user.userId, id, body)
  }
}

@ApiTags('reminders')
@Controller('staff')
export class StaffController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(@StudioId() studioId: string, @Query(zod(staffListQuerySchema)) q: StaffListQuery) {
    return this.reminders.staffList(studioId, q)
  }

  @Post()
  @ApiZodBody(staffSchema)
  create(@StudioId() studioId: string, @Body(zod(staffSchema)) body: z.output<typeof staffSchema>) {
    return this.reminders.createStaff(studioId, body)
  }

  @Patch(':id')
  @ApiZodBody(staffSchema)
  update(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(staffSchema)) body: z.output<typeof staffSchema>) {
    return this.reminders.updateStaff(studioId, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.reminders.deleteStaff(studioId, id)
  }

  @Get(':id/reminders')
  reminderList(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.staffReminders(studioId, id)
  }

  /** One reminder for this staff member, plus one for each in "Also send to". */
  @Post(':id/reminders')
  @ApiZodBody(staffReminderSchema)
  addReminder(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(zod(staffReminderSchema)) body: z.output<typeof staffReminderSchema>) {
    return this.reminders.createStaffReminders(studioId, user.userId, id, body)
  }
}

@ApiTags('reminders')
@Controller('photo-selection')
export class PhotoSelectionRemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get(':projectId/reminders')
  list(@StudioId() studioId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.reminders.selectionReminders(studioId, projectId)
  }

  /** One reminder, or several with auto-repeat (every N days, at most M times; stopped once photos are selected). */
  @Post(':projectId/reminders')
  @ApiZodBody(selectionReminderSchema)
  add(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('projectId', ParseUUIDPipe) projectId: string, @Body(zod(selectionReminderSchema)) body: z.output<typeof selectionReminderSchema>) {
    return this.reminders.createSelectionReminders(studioId, user.userId, projectId, body)
  }
}

@ApiTags('reminders')
@Controller('reminders')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  /** WhatsApp credit, whether sending is automatic, and the Photo Selection auto-reminder setting. */
  @Get('status')
  status(@StudioId() studioId: string) {
    return this.reminders.status(studioId)
  }

  @Patch('settings')
  @ApiZodBody(reminderSettingsSchema)
  settings(@StudioId() studioId: string, @Body(zod(reminderSettingsSchema)) body: z.output<typeof reminderSettingsSchema>) {
    return this.reminders.updateSettings(studioId, body)
  }

  @Patch(':id')
  @ApiZodBody(reminderUpdateSchema)
  update(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(reminderUpdateSchema)) body: z.output<typeof reminderUpdateSchema>) {
    return this.reminders.updateReminder(studioId, id, body)
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.reminders.deleteReminder(studioId, id)
  }

  /** "Send on WhatsApp" for a Ready reminder: charges the credit and returns the text to open in WhatsApp. */
  @Post(':id/send')
  send(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.reminders.sendManually(studioId, user.userId, id)
  }
}
