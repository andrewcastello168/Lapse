import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { requestZone, type AuthenticatedRequest } from '../auth/request.js';
import {
  CreateTrackedItemDto,
  TrackedQueryDto,
  UpdateTrackedItemDto,
} from './dto/tracked-item.dto.js';
import { TrackedItemsService } from './tracked-items.service.js';
@Controller('v2/user-items')
@UseGuards(JwtAuthGuard)
export class TrackedItemsController {
  constructor(private readonly service: TrackedItemsService) {}
  @Get() list(@Req() r: AuthenticatedRequest, @Query() q: TrackedQueryDto) {
    return this.service.findAll(r.user.sub, q, requestZone(r));
  }
  @Get(':id') one(
    @Req() r: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(r.user.sub, id, requestZone(r));
  }
  @Post('preview') preview(
    @Req() r: AuthenticatedRequest,
    @Body() b: CreateTrackedItemDto,
  ) {
    return this.service.preview(b, requestZone(r));
  }
  @Post() create(
    @Req() r: AuthenticatedRequest,
    @Body() b: CreateTrackedItemDto,
  ) {
    return this.service.create(r.user.sub, b, requestZone(r));
  }
  @Patch(':id') update(
    @Req() r: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: UpdateTrackedItemDto,
  ) {
    return this.service.update(r.user.sub, id, b, requestZone(r));
  }
  @Delete(':id') remove(
    @Req() r: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(r.user.sub, id);
  }
}
