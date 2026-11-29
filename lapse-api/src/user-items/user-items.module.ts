import { Module } from '@nestjs/common';

import { UserItemsController } from './user-items.controller.js';
import { UserItemsService } from './user-items.service.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { TrackedItemsController } from './tracked-items.controller.js';
import { TrackedTimelineService } from './tracked-timeline.service.js';
import { TrackedTimelineController } from './tracked-timeline.controller.js';
import { TimelineService } from '../timeline/timeline.service.js';
import { TrackedItemsService } from './tracked-items.service.js';
import { CategoriesModule } from '../categories/categories.module.js';

@Module({
  imports: [AuthModule, DatabaseModule, CategoriesModule],
  controllers: [
    UserItemsController,
    TrackedItemsController,
    TrackedTimelineController,
  ],
  providers: [
    UserItemsService,
    TrackedItemsService,
    TrackedTimelineService,
    TimelineService,
  ],
  exports: [TrackedItemsService],
})
export class UserItemsModule {}
