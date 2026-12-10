import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { reportQuerySchema, type ReportRange } from '@weddyzone/shared'
import { StudioId } from '../auth/auth.decorators'
import { zod } from '../common/zod'
import { ReportsService } from './reports.service'

/** Reports (studio only, read only). Another studio's booking or event is a 404. */
@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('overview')
  overview(@StudioId() studioId: string, @Query(zod(reportQuerySchema)) q: ReportRange) {
    return this.reports.overview(studioId, q)
  }

  @Get('bookings/:id')
  booking(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.job(studioId, 'booking', id)
  }

  @Get('events/:id')
  event(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.job(studioId, 'event', id)
  }
}
