import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NotificationsModule } from './notifications/notifications.module.js';
import { IntegrationModule } from './integrations/integration.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DatabaseModule } from './database/database.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { ItemsModule } from './items/items.module.js';
import { AuthModule } from './auth/auth.module.js';
import { UserItemsModule } from './user-items/user-items.module.js';
import { TimelineModule } from './timeline/timeline.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    CategoriesModule,
    ItemsModule,
    AuthModule,
    UserItemsModule,
    TimelineModule,
    NotificationsModule,
    IntegrationModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}