import { Body, Controller, Get, Post, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { bookingInvoiceSchema } from '@weddyzone/shared'
import { z } from 'zod'
import { StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { BookingInvoicesService } from './booking-invoices.service'

/** "a,b,c" → up to 200 uuids. */
const idsQuery = z.object({ ids: z.preprocess((v) => (typeof v === 'string' && v ? v.split(',') : []), z.array(z.uuid()).max(200)) })

/** Invoices made from bookings (the bookings table's Invoice column). Another studio's booking is a 404. */
@ApiTags('invoices')
@Controller('booking-invoices')
export class BookingInvoicesController {
  constructor(private readonly bookingInvoices: BookingInvoicesService) {}

  /** Which of these bookings have an invoice. */
  @Get()
  list(@StudioId() studioId: string, @Query(zod(idsQuery)) q: z.output<typeof idsQuery>) {
    return this.bookingInvoices.list(studioId, q.ids)
  }

  @Post()
  @ApiZodBody(bookingInvoiceSchema)
  create(@StudioId() studioId: string, @Body(zod(bookingInvoiceSchema)) body: z.output<typeof bookingInvoiceSchema>) {
    return this.bookingInvoices.create(studioId, body)
  }
}
