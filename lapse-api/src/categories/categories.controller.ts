import {
  Controller,
  Get,
  ParseBoolPipe,
  Query,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CategoriesService } from './categories.service.js';

@Controller('categories')
@UseGuards(JwtAuthGuard)
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  findAll(
    @Query('includeEvents', new ParseBoolPipe({ optional: true }))
    includeEvents = false,
  ) {
    return this.categoriesService.findAll(includeEvents ? 'ALL' : 'EXPIRATION');
  }
}
