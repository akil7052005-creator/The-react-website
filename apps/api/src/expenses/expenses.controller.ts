import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { ApiConsumes, ApiTags } from '@nestjs/swagger'
import { EXPENSE_ATTACHMENT_MAX_MB, expenseCategorySchema, expenseEntrySchema, expenseListQuerySchema, type ExpenseListQuery } from '@weddyzone/shared'
import { z } from 'zod'
import { AuthUser, CurrentUser, StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { type UploadedFile as Upload } from '../core/files.service'
import { uploadOptions } from '../studio/upload-options'
import { ExpensesService } from './expenses.service'

type Entry = z.output<typeof expenseEntrySchema>
type Category = z.output<typeof expenseCategorySchema>

/** Expenses (studio only). Everything is scoped to the logged-in studio: anything else is a 404. */
@ApiTags('expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  // Page 1 and its summary cards.
  @Get('customers')
  customers(@StudioId() studioId: string, @Query(zod(expenseListQuerySchema)) q: ExpenseListQuery) {
    return this.expenses.customers(studioId, q)
  }

  @Get('summary')
  summary(@StudioId() studioId: string, @Query(zod(expenseListQuerySchema)) q: ExpenseListQuery) {
    return this.expenses.summary(studioId, q)
  }

  // Page 2.
  @Get('customers/:customerId')
  customer(@StudioId() studioId: string, @Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.expenses.customer(studioId, customerId)
  }

  /** The customer's events, for the form's Event dropdown. */
  @Get('customers/:customerId/events')
  customerEvents(@StudioId() studioId: string, @Param('customerId', ParseUUIDPipe) customerId: string) {
    return this.expenses.customerEvents(studioId, customerId)
  }

  // Entries.
  @Get('entries/:entryId')
  entry(@StudioId() studioId: string, @Param('entryId', ParseUUIDPipe) entryId: string) {
    return this.expenses.entry(studioId, entryId)
  }

  @Post('entries')
  @ApiZodBody(expenseEntrySchema)
  create(@StudioId() studioId: string, @CurrentUser() user: AuthUser, @Body(zod(expenseEntrySchema)) body: Entry) {
    return this.expenses.create(studioId, user.userId, body)
  }

  @Put('entries/:entryId')
  @ApiZodBody(expenseEntrySchema)
  update(@StudioId() studioId: string, @Param('entryId', ParseUUIDPipe) entryId: string, @Body(zod(expenseEntrySchema)) body: Entry) {
    return this.expenses.update(studioId, entryId, body)
  }

  @Delete('entries/:entryId')
  @HttpCode(204)
  async remove(@StudioId() studioId: string, @Param('entryId', ParseUUIDPipe) entryId: string) {
    await this.expenses.remove(studioId, entryId)
  }

  /** multipart/form-data with one `file`: a bill or receipt (image or PDF, up to 5 MB). */
  @Post('entries/:entryId/attachments')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', uploadOptions(EXPENSE_ATTACHMENT_MAX_MB)))
  addAttachment(@StudioId() studioId: string, @Param('entryId', ParseUUIDPipe) entryId: string, @UploadedFile() file: Upload | undefined) {
    return this.expenses.addAttachment(studioId, entryId, file)
  }

  @Delete('entries/:entryId/attachments/:attachmentId')
  @HttpCode(204)
  async removeAttachment(@StudioId() studioId: string, @Param('entryId', ParseUUIDPipe) entryId: string, @Param('attachmentId', ParseUUIDPipe) attachmentId: string) {
    await this.expenses.removeAttachment(studioId, entryId, attachmentId)
  }

  // Categories.
  @Get('categories')
  categories(@StudioId() studioId: string) {
    return this.expenses.categories(studioId)
  }

  @Post('categories')
  @ApiZodBody(expenseCategorySchema)
  createCategory(@StudioId() studioId: string, @Body(zod(expenseCategorySchema)) body: Category) {
    return this.expenses.createCategory(studioId, body.name)
  }

  @Patch('categories/:id')
  @ApiZodBody(expenseCategorySchema)
  renameCategory(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(expenseCategorySchema)) body: Category) {
    return this.expenses.renameCategory(studioId, id, body.name)
  }

  @Delete('categories/:id')
  @HttpCode(204)
  async deleteCategory(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.expenses.deleteCategory(studioId, id)
  }
}
