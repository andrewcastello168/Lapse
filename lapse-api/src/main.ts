import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ValidationPipe } from '@nestjs/common';
import { DatabaseExceptionFilter } from './database/database-exception.filter.js';
import { limitIntegrationRequests } from './integrations/http.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  limitIntegrationRequests(app);

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.useGlobalFilters(new DatabaseExceptionFilter());

  app.enableCors({
    origin: '*',
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Timezone',
      'Idempotency-Key',
      'If-Match',
    ],
    exposedHeaders: ['ETag', 'Location', 'Idempotency-Replayed', 'Retry-After'],
  });

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}

bootstrap().catch((error) => {
  console.error('[BOOT] Fatal error:', error);
  process.exit(1);
});
