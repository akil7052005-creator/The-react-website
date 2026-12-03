import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { studioCategorySchema } from '@weddyzone/shared'
import { z } from 'zod'
import { StudioId } from '../auth/auth.decorators'
import { ApiZodBody, zod } from '../common/zod'
import { assertSharedCategoriesOn, SharedCategoriesService } from './shared-categories.service'

/**
 * The studio's shared category list (Customer quotations and Assign team). 404 while
 * SHARED_CATEGORIES_ENABLED is off; another studio's category is a 404.
 */
@ApiTags('categories')
@Controller('categories')
export class StudioCategoriesController {
  constructor(private readonly categories: SharedCategoriesService) {}

  @Get()
  list(@StudioId() studioId: string) {
    assertSharedCategoriesOn()
    return this.categories.list(studioId)
  }

  @Post()
  @ApiZodBody(studioCategorySchema)
  add(@StudioId() studioId: string, @Body(zod(studioCategorySchema)) body: z.output<typeof studioCategorySchema>) {
    assertSharedCategoriesOn()
    return this.categories.add(studioId, body.name)
  }

  @Patch(':id')
  @ApiZodBody(studioCategorySchema)
  rename(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string, @Body(zod(studioCategorySchema)) body: z.output<typeof studioCategorySchema>) {
    assertSharedCategoriesOn()
    return this.categories.rename(studioId, id, body.name)
  }

  @Delete(':id')
  remove(@StudioId() studioId: string, @Param('id', ParseUUIDPipe) id: string) {
    assertSharedCategoriesOn()
    return this.categories.remove(studioId, id)
  }
}
