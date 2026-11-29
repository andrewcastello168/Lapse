import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsArray, IsIn, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { requestZone, type AuthenticatedRequest } from '../auth/request.js';
import {
  QueryTimelineDto,
  ReminderQueryDto,
} from '../timeline/query-timeline.dto.js';
import { TrackedTimelineService } from './tracked-timeline.service.js';
import { TrackedQueryDto } from './dto/tracked-item.dto.js';
import type { EventOffset } from '../expiration/events.js';
class EventRulesDto {
  @IsIn(['INHERIT', 'OVERRIDE', 'DISABLED']) mode!: string;
  @IsOptional() @IsArray() eventOffsets?: EventOffset[];
}
@Controller('v2')
@UseGuards(JwtAuthGuard)
export class TrackedTimelineController {
  constructor(private readonly service: TrackedTimelineService) {}
  @Get('catalog') catalog(@Query() q: TrackedQueryDto) {
    return this.service.catalog(
      q.kind === 'ALL' ? 'EXPIRATION' : q.kind,
      q.categoryId,
    );
  }
  @Get('timeline') timeline(
    @Req() r: AuthenticatedRequest,
    @Query() q: QueryTimelineDto,
  ) {
    return this.service.timeline(r.user.sub, q, requestZone(r));
  }
  @Get('reminders') reminders(
    @Req() r: AuthenticatedRequest,
    @Query() q: ReminderQueryDto,
  ) {
    return this.service.reminders(r.user.sub, q, requestZone(r));
  }
  @Get('user-items/:id/reminders') rules(
    @Req() r: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.preferences(r.user.sub, id);
  }
  @Patch('user-items/:id/reminders') save(
    @Req() r: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: EventRulesDto,
  ) {
    return this.service.preferences(r.user.sub, id, b);
  }
}
