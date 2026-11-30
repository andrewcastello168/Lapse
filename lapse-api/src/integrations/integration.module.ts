import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { UserItemsModule } from '../user-items/user-items.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { IntegrationBrowser } from './browser.js';
import { integrationConfig } from './config.js';
import { INTEGRATION_CONFIG, IntegrationOAuth } from './oauth.service.js';
import { IntegrationResources } from './resources.js';
import { IntegrationTokenController } from './token.controller.js';
import { IntegrationMutations } from './mutations.js';

@Module({
  imports: [AuthModule, DatabaseModule, UserItemsModule, NotificationsModule],
  providers: [
    IntegrationOAuth,
    IntegrationMutations,
    { provide: INTEGRATION_CONFIG, useFactory: () => integrationConfig() },
  ],
  controllers: [
    IntegrationBrowser,
    IntegrationTokenController,
    IntegrationResources,
  ],
})
export class IntegrationModule {}
