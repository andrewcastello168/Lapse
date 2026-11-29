// Used only by test-local-db.mjs --serve. No .env or production connection.
import 'reflect-metadata';
import knex from 'knex';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { ValidationPipe } from '@nestjs/common';
export async function serve() {
  if (
    process.env.DB_HOST !== '127.0.0.1' ||
    process.env.DB_PORT !== '55432' ||
    !/^lapse_events_test_[a-f0-9]{12}$/.test(process.env.DB_NAME ?? '')
  )
    throw new Error('Use the disposable local harness');
  const { DATABASE } = await import('../dist/database/database.js');
  const { AuthModule } = await import('../dist/auth/auth.module.js');
  const { UserItemsModule } =
    await import('../dist/user-items/user-items.module.js');
  const { TimelineModule } =
    await import('../dist/timeline/timeline.module.js');
  const { CategoriesModule } =
    await import('../dist/categories/categories.module.js');
  const { ItemsModule } = await import('../dist/items/items.module.js');
  const { NotificationsModule } =
    await import('../dist/notifications/notifications.module.js');
  const { DatabaseExceptionFilter } =
    await import('../dist/database/database-exception.filter.js');
  const db = knex({
    client: 'pg',
    connection: {
      host: '127.0.0.1',
      port: 55432,
      user: 'postgres',
      password: 'lapse-local-tests',
      database: process.env.DB_NAME,
    },
    pool: { min: 0, max: 4 },
  });
  let app;
  try {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }),
        AuthModule,
        UserItemsModule,
        TimelineModule,
        CategoriesModule,
        ItemsModule,
        NotificationsModule,
      ],
    })
      .overrideProvider(DATABASE)
      .useValue(db)
      .compile();
    app = module.createNestApplication({ logger: ['error', 'warn'] });
    app.enableCors({ origin: 'http://127.0.0.1:8083' });
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new DatabaseExceptionFilter());
    let stop;
    const stopped = new Promise((resolve) => {
      stop = resolve;
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
    // Test harness only: an explicit loopback stop permits finally/drop on Windows.
    app.getHttpAdapter().post('/__feature-test/stop', (req, res) => {
      if (req.headers['x-lapse-local-fixture'] !== 'stop')
        return res.status(403).end();
      res.status(200).end('Stopping disposable fixture');
      stop();
    });
    await app.listen(3199, '127.0.0.1');
    const r = await fetch('http://127.0.0.1:3199/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Feature QA',
        email: 'feature@example.test',
        password: 'Lapse-local-feature-42',
      }),
    });
    if (!r.ok) throw new Error('Local demo account failed');
    console.log(
      'Disposable feature API: http://127.0.0.1:3199. Demo login: feature@example.test / Lapse-local-feature-42 (local dummy account only). Stop with Ctrl+C to drop its temporary database.',
    );
    await stopped;
  } finally {
    if (app) await app.close();
    await db.destroy();
  }
}
