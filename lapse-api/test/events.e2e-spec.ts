import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import knex, { type Knex } from 'knex';
import { randomUUID } from 'node:crypto';
import { UserItemsModule } from '../src/user-items/user-items.module.js';
import { TimelineModule } from '../src/timeline/timeline.module.js';
import { CategoriesModule } from '../src/categories/categories.module.js';
import { ItemsModule } from '../src/items/items.module.js';
import { NotificationsModule } from '../src/notifications/notifications.module.js';
import { DATABASE } from '../src/database/database.js';
import { DatabaseExceptionFilter } from '../src/database/database-exception.filter.js';
import { eventReminders, type EventItem } from '../src/expiration/events.js';
describe.skipIf(process.env.RUN_DB_TESTS !== '1')(
  'feature HTTP, migrations and atomic event delivery (disposable local DB)',
  () => {
    let db: Knex,
      app: INestApplication,
      access: string,
      other: string,
      userId: string,
      category: number,
      eventId: string,
      expiryId: string;
    const device = randomUUID();
    beforeAll(async () => {
      if (
        process.env.DB_HOST !== '127.0.0.1' ||
        process.env.DB_PORT !== '55432' ||
        !/^lapse_events_test_[a-f0-9]{12}$/.test(process.env.DB_NAME ?? '')
      )
        throw new Error(
          'Use scripts/test-local-db.mjs; never run this suite against a populated DB',
        );
      db = knex({
        client: 'pg',
        connection: {
          host: '127.0.0.1',
          port: 55432,
          user: 'postgres',
          password: 'lapse-local-tests',
          database: process.env.DB_NAME,
        },
        pool: { min: 0, max: 6 },
      });
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }),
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
      app = module.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      app.useGlobalFilters(new DatabaseExceptionFilter());
      await app.init();
      const [a, b] = await db('master_users')
        .insert(
          [1, 2].map((n) => ({
            name: 'Feature ' + n,
            email: randomUUID() + '@example.test',
            password: 'local-fixture-not-a-password',
            is_active: true,
          })),
        )
        .returning('id');
      userId = a.id;
      access = app.get(JwtService).sign({ sub: a.id, ver: 0 });
      other = app.get(JwtService).sign({ sub: b.id, ver: 0 });
      category = (
        await db('master_categories').where('name', 'Personal').first()
      ).id;
    }, 30000);
    afterAll(async () => {
      if (app) await app.close();
      if (db) await db.destroy();
    });
    const auth = (
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      token = access,
    ) =>
      request(app.getHttpServer())
        [method](path)
        .set('Authorization', 'Bearer ' + token)
        .set('X-Timezone', 'Asia/Jakarta');
    const eventBody = () => ({
      itemKind: 'EVENT',
      mcId: category,
      itemName: 'Review',
      repeatMode: 'RECURRING',
      recurrenceDays: 7,
      event: {
        startDate: '2025-02-03',
        startTime: '09:00',
        endDate: '2025-02-03',
        endTime: '10:00',
        timezone: 'Asia/Jakarta',
        allDay: false,
      },
      notes: 'Private\nSecond line',
      notificationMessage: 'Bring ID',
    });
    it('preserves catalog IDs and prevents legacy clients from seeing event templates', async () => {
      const legacy = await auth('get', '/items').expect(200),
        events = await auth(
          'get',
          '/v2/catalog?kind=EVENT&categoryId=' + category,
        ).expect(200);
      expect(legacy.body).toHaveLength(40);
      expect(
        events.body.some((r: { name: string }) => r.name === 'Birthday'),
      ).toBe(true);
      expect(
        await db('master_item_templates')
          .where('item_kind', 'EXPIRATION')
          .count('* as n')
          .first(),
      ).toMatchObject({ n: '40' });
      await request(app.getHttpServer()).get('/v2/user-items').expect(401);
    });
    it('sorts Others last on every category catalog and lists shared categories once', async () => {
      const names = async (path: string) => {
        const response = await auth('get', path).expect(200);
        return response.body.map((row: { name: string }) => row.name);
      };
      const expirations = [
        'Identity',
        'Legal',
        'Subscription',
        'Vehicle',
        'Finance',
        'Insurance',
        'Membership',
        'Property',
        'Travel',
        'Others',
      ];
      expect(await names('/categories')).toEqual(expirations);
      expect(await names('/v2/catalog?kind=EXPIRATION')).toEqual(expirations);
      expect(await names('/v2/catalog?kind=EVENT')).toEqual([
        'Travel',
        'Work',
        'Personal',
        'Others',
      ]);
      expect(await names('/categories?includeEvents=true')).toEqual([
        ...expirations.slice(0, -1),
        'Work',
        'Personal',
        'Others',
      ]);
      await auth('get', '/categories?includeEvents=invalid').expect(400);
    });
    it('persists shared content on predefined and custom expirations without changing renewals', async () => {
      const result = await auth('post', '/user-items')
        .send({
          mcId: 1,
          itemName: 'Permit',
          expiryType: 'RECURRING',
          expiryDate: '2025-02-01',
          reminderTimes: [1, 7],
          recurrenceMonths: 1,
          renewalMode: 'MANUAL',
          notes: 'Private',
          notificationMessage: 'Pay permit',
        })
        .expect(201);
      expiryId = result.body.id;
      const rule = await auth('get', '/notifications/items/' + expiryId).expect(
        200,
      );
      expect(rule.body).toMatchObject({ mode: 'OVERRIDE', offsets: [1, 7] });
      expect(result.body.notes).toBe('Private');
      await auth('post', '/user-items/' + expiryId + '/renew')
        .send({
          expected_expiry_date: '2025-02-01',
          new_expiry_date: '2025-03-01',
        })
        .expect(201);
      const changed = await auth('patch', '/user-items/' + expiryId)
        .send({ notes: 'Changed\nnotes', notificationMessage: null })
        .expect(200);
      expect(changed.body.expiry_date).toBe('2025-02-01');
      expect(changed.body.renewed_through).toBe('2025-03-01');
      expect(changed.body.notification_message).toBeNull();
      const predefined = await auth('post', '/user-items')
        .send({
          miId: 1,
          expiryType: 'NEVER',
          notes: 'Predefined note',
          notificationMessage: 'Custom',
        })
        .expect(201);
      expect(predefined.body.notes).toBe('Predefined note');
      await auth('patch', '/user-items/' + predefined.body.id)
        .send({ notificationMessage: 'x'.repeat(301) })
        .expect(400);
      await auth('get', '/user-items/' + expiryId, other).expect(404);
    });
    it('saves an event and its reminders together, refreshing the existing delivery pointer', async () => {
      const base = eventBody();
      const { body: item } = await auth('post', '/v2/user-items')
        .send({ ...base, reminderTimes: [5, 60] })
        .expect(201);
      expect(item.reminder_times).toEqual([5, 60]);
      const query = () =>
        db('notification_item_preferences').where('item_id', item.id).first();
      const before = await query();
      await auth('patch', '/v2/user-items/' + item.id, other)
        .send({ expectedVersion: Number(item.version), reminderTimes: [] })
        .expect(404);
      await auth('patch', '/v2/user-items/' + item.id)
        .send({
          expectedVersion: Number(item.version),
          itemName: 'Must roll back',
          reminderTimes: [-1],
        })
        .expect(400);
      expect(await query()).toEqual(before);
      const { body: allDay } = await auth('patch', '/v2/user-items/' + item.id)
        .send({
          expectedVersion: Number(item.version),
          event: {
            allDay: true,
            startDate: base.event.startDate,
            timezone: base.event.timezone,
            reminderTime: '09:30',
          },
          reminderTimes: [1, 7],
        })
        .expect(200);
      expect(allDay.item_name).toBe(base.itemName);
      expect(allDay.reminder_times).toEqual([1, 7]);
      expect(allDay.event.all_day_reminder_time).toBe('09:30:00');
      const dayRule = await query();
      expect(Number(dayRule.cache_generation)).toBeGreaterThan(
        Number(before.cache_generation),
      );
      expect(dayRule.next_due_at).toBeInstanceOf(Date);
      expect(dayRule.event_offsets).toEqual([
        { unit: 'DAY', value: 1 },
        { unit: 'DAY', value: 7 },
      ]);
      const { body: disabled } = await auth(
        'patch',
        '/v2/user-items/' + item.id,
      )
        .send({ expectedVersion: Number(allDay.version), reminderTimes: [] })
        .expect(200);
      expect(disabled.reminder_times).toEqual([]);
      const { body: inherited } = await auth(
        'patch',
        '/v2/user-items/' + item.id,
      )
        .send({
          expectedVersion: Number(disabled.version),
          reminderTimes: null,
        })
        .expect(200);
      expect(inherited.reminder_times).toBeNull();
      expect(inherited.event.all_day_reminder_time).toBe('09:30:00');
      await auth('delete', '/v2/user-items/' + item.id).expect(200);
    });
    it('creates an anchored event atomically and isolates legacy CRUD and ownership', async () => {
      const result = await auth('post', '/v2/user-items')
        .send(eventBody())
        .expect(201);
      eventId = result.body.id;
      expect(result.body.event.start_date).toBe('2025-02-03');
      expect(result.body.event.duration_seconds).toBe(3600);
      expect(result.body.effective_expiry_date).toBeUndefined();
      expect(result.body.notification_message).toBe('Bring ID');
      await auth('get', '/user-items/' + eventId).expect(404);
      await auth('delete', '/user-items/' + eventId).expect(404);
      await auth('get', '/v2/user-items/' + eventId, other).expect(404);
      await auth('patch', '/v2/user-items/' + eventId, other)
        .send({ notes: 'hack', expectedVersion: 1 })
        .expect(404);
      expect(
        (await auth('get', '/user-items').expect(200)).body.some(
          (r: { id: string }) => r.id === eventId,
        ),
      ).toBe(false);
      const listed = await auth(
        'get',
        '/v2/user-items?kind=EVENT&search=Review',
      ).expect(200);
      expect(listed.body.total).toBe(1);
      expect(listed.body.data[0].notes).toBeUndefined();
      const timeline = await auth(
        'get',
        '/v2/timeline?from=2027-02-01&to=2027-02-08',
      ).expect(200);
      expect(
        timeline.body.data.filter(
          (r: { itemKind: string }) => r.itemKind === 'EVENT',
        ),
      ).toHaveLength(2);
    });
    it('supports editable event templates and rejects incompatible catalog types', async () => {
      const template = await db('master_item_templates')
        .where('template_key', 'event:birthday')
        .first();
      const b = eventBody();
      const result = await auth('post', '/v2/user-items')
        .send({
          ...b,
          miId: Number(template.mi_id),
          itemName: 'Mum’s birthday',
          repeatMode: 'RECURRING',
          recurrenceYears: 1,
          recurrenceDays: 0,
          event: {
            startDate: '2024-02-29',
            allDay: true,
            timezone: 'Asia/Jakarta',
          },
        })
        .expect(201);
      expect(result.body.item_name).toBe('Mum’s birthday');
      expect(result.body.event.duration_days).toBe(1);
      await auth('post', '/v2/user-items')
        .send({ ...b, miId: 1 })
        .expect(404);
      await auth('post', '/v2/user-items')
        .send({ ...b, mcId: 1 })
        .expect(400);
    });
    it('rejects bad nested payloads, nonexistent clocks, URLs, and stale event writes', async () => {
      await auth('post', '/v2/user-items')
        .send({ ...eventBody(), event: undefined })
        .expect(400);
      await auth('post', '/v2/user-items')
        .send({
          ...eventBody(),
          event: { ...eventBody().event, timezone: 'wrong' },
        })
        .expect(400);
      await auth('patch', '/v2/user-items/' + eventId)
        .send({ event: { startDate: 'bad' }, expectedVersion: 1 })
        .expect(400);
      await auth('patch', '/v2/user-items/' + eventId)
        .send({ itemKind: 'EXPIRATION', expectedVersion: 1 })
        .expect(400);
      const before = await db('notification_item_preferences')
        .where('item_id', eventId)
        .first();
      const changed = await auth('patch', '/v2/user-items/' + eventId)
        .send({ notes: 'Only notes', expectedVersion: 1 })
        .expect(200);
      expect(changed.body.schedule_revision).toBe(1);
      const after = await db('notification_item_preferences')
        .where('item_id', eventId)
        .first();
      expect(after.cache_generation).toBe(before.cache_generation);
      await auth('patch', '/v2/user-items/' + eventId)
        .send({ notes: 'stale', expectedVersion: 1 })
        .expect(409);
      const same = await auth('patch', '/v2/user-items/' + eventId)
        .send({
          ...eventBody(),
          expectedVersion: Number(changed.body.version),
          mcId: category,
        })
        .expect(200);
      expect(same.body.schedule_revision).toBe(1);
    });
    it('fixes local overrides and carries custom body into the authoritative local plan', async () => {
      const future = new Date(Date.now() + 10 * 86400000)
        .toISOString()
        .slice(0, 10);
      const r = await auth('post', '/user-items')
        .send({
          mcId: 1,
          itemName: 'Local override',
          expiryType: 'ONCE',
          expiryDate: future,
          notificationMessage: 'Custom body',
        })
        .expect(201);
      await auth('patch', '/notifications/items/' + r.body.id)
        .send({ mode: 'OVERRIDE', offsets: [1, 0] })
        .expect(200);
      const plan = await auth('get', '/v2/reminders?offsets=7&hour=9').expect(
          200,
        ),
        matching = plan.body.data.filter(
          (p: { itemId: string }) => p.itemId === r.body.id,
        );
      expect(matching.map((p: { offset: number }) => p.offset)).toEqual([1, 0]);
      expect(
        matching.every((p: { body: string }) => p.body === 'Custom body'),
      ).toBe(true);
      expect(JSON.stringify(matching)).not.toContain('Private');
      await auth('patch', '/notifications/items/' + r.body.id)
        .send({ mode: 'DISABLED', offsets: [] })
        .expect(200);
      expect(
        (await auth('get', '/v2/reminders?offsets=7&hour=9')).body.data.some(
          (p: { itemId: string }) => p.itemId === r.body.id,
        ),
      ).toBe(false);
      await auth('patch', '/v2/user-items/' + eventId + '/reminders')
        .send({ mode: 'OVERRIDE', eventOffsets: [{ unit: 'DAY', value: 1 }] })
        .expect(400);
    });
    it('enforces subtype, catalog, RLS and function permissions in PostgreSQL', async () => {
      await expect(
        db('user_items').insert({
          user_id: userId,
          item_kind: 'EVENT',
          mc_id: category,
          item_name: 'Missing child',
          expiry_type: 'ONCE',
        }),
      ).rejects.toMatchObject({ code: '23514' });
      const rows = (
        await db.raw(
          "SELECT c.relname,c.relrowsecurity AS rls,has_table_privilege('anon',c.oid,'SELECT') AS anon,has_table_privilege('authenticated',c.oid,'INSERT') AS auth,has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS service FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('user_item_events','master_item_templates','master_category_item_types')",
        )
      ).rows;
      expect(rows).toHaveLength(3);
      for (const row of rows)
        expect(row).toMatchObject({
          rls: true,
          anon: false,
          auth: false,
          service: true,
        });
      expect(
        (
          await db.raw(
            "SELECT has_function_privilege('anon','public.lapse_event_claim(uuid,uuid,bigint,jsonb)','EXECUTE') AS allowed",
          )
        ).rows[0].allowed,
      ).toBe(false);
      await db.transaction(async (t) => {
        await t.raw('SET LOCAL ROLE service_role');
        expect(await t('user_items').where('id', eventId).first()).toBeTruthy();
      });
    });
    it('leases due pointers once under concurrency, claims per device once, and invalidates stale leases', async () => {
      const start = new Date(Date.now() - 60000);
      const date = start.toISOString().slice(0, 10),
        time = start.toISOString().slice(11, 16);
      const r = await auth('post', '/v2/user-items')
        .send({
          ...eventBody(),
          repeatMode: 'ONCE',
          event: {
            startDate: date,
            startTime: time,
            timezone: 'UTC',
            allDay: false,
          },
        })
        .expect(201);
      await auth('patch', '/v2/user-items/' + r.body.id + '/reminders')
        .send({
          mode: 'OVERRIDE',
          eventOffsets: [{ unit: 'MINUTE', value: 0 }],
        })
        .expect(200);
      await db.raw('SELECT public.lapse_push_register_v2(?,?,?,?,?::jsonb,?)', [
        userId,
        device,
        'ExpoPushToken[local_test]',
        true,
        JSON.stringify({
          enabled: true,
          offsets: [7, 1, 0],
          hour: 9,
          timezone: 'UTC',
        }),
        0,
      ]);
      // Keep this test focused on one due pointer.
      await db('notification_item_preferences')
        .whereNot('item_id', r.body.id)
        .update({ next_due_at: null });
      expect(
        (await db.raw('SELECT public.lapse_event_batch() AS batch')).rows[0]
          .batch,
      ).toBeNull();
      expect(
        (await db.raw('SELECT public.lapse_push_batch() AS batch')).rows[0]
          .batch,
      ).toBeNull();
      const handoff = (owner: string) =>
        db.raw('SELECT public.lapse_push_handoff(?,?,0,true) AS ready', [
          owner,
          device,
        ]);
      expect((await handoff(randomUUID())).rows[0].ready).toBe(false);
      expect((await handoff(userId)).rows[0].ready).toBe(true);
      await db('notification_item_preferences')
        .whereNot('item_id', r.body.id)
        .update({ next_due_at: null });
      const transition = (
        await db.raw('SELECT public.lapse_event_batch() AS batch')
      ).rows[0].batch;
      const beforeHandoff = eventReminders(
        transition.item as EventItem,
        [{ unit: 'MINUTE', value: 0 }],
        Date.now() - 600000,
        Date.now(),
      )[0];
      expect(
        (
          await db.raw(
            'SELECT public.lapse_event_claim(?,?,?,?::jsonb) AS claims',
            [
              r.body.id,
              transition.lease,
              transition.generation,
              JSON.stringify([{ ...beforeHandoff, deviceId: device }]),
            ],
          )
        ).rows[0].claims,
      ).toEqual([]);
      await db('notification_devices')
        .where('id', device)
        .update({ scheduled_ready_at: new Date(Date.now() - 3600000) });
      await db('notification_item_preferences')
        .whereNot('item_id', r.body.id)
        .update({ next_due_at: null });
      const batches = await Promise.all([
        db.raw('SELECT public.lapse_event_batch() AS batch'),
        db.raw('SELECT public.lapse_event_batch() AS batch'),
      ]);
      const claimed = batches.map((b) => b.rows[0].batch).filter(Boolean);
      expect(claimed).toHaveLength(1);
      const batch = claimed[0];
      expect(batch.item.notes).toBeUndefined();
      const plan = eventReminders(
        batch.item as EventItem,
        [{ unit: 'MINUTE', value: 0 }],
        Date.now() - 600000,
        Date.now(),
      )[0];
      expect(plan).toBeTruthy();
      const payload = JSON.stringify([{ ...plan, deviceId: device }]);
      const claim = () =>
        db.raw('SELECT public.lapse_event_claim(?,?,?,?::jsonb) AS claims', [
          r.body.id,
          batch.lease,
          batch.generation,
          payload,
        ]);
      expect((await claim()).rows[0].claims).toHaveLength(1);
      expect((await claim()).rows[0].claims).toHaveLength(0);
      for (let expected = 2; expected <= 3; expected++) {
        await db.raw('SELECT public.lapse_push_results(?::jsonb)', [
          JSON.stringify([{ id: plan.id, deviceId: device, state: 'retry' }]),
        ]);
        expect((await claim()).rows[0].claims).toHaveLength(0);
        await db('notification_attempts')
          .where({ reminder_id: plan.id, device_id: device })
          .update({ updated_at: new Date(Date.now() - 46000) });
        expect((await claim()).rows[0].claims).toHaveLength(1);
        expect(
          (
            await db('notification_attempts')
              .where({ reminder_id: plan.id, device_id: device })
              .first()
          ).attempt_count,
        ).toBe(expected);
      }
      await db.raw('SELECT public.lapse_push_results(?::jsonb)', [
        JSON.stringify([{ id: plan.id, deviceId: device, state: 'retry' }]),
      ]);
      await db('notification_attempts')
        .where({ reminder_id: plan.id, device_id: device })
        .update({ updated_at: new Date(Date.now() - 46000) });
      expect((await claim()).rows[0].claims).toHaveLength(0);

      await auth('patch', '/v2/user-items/' + r.body.id)
        .send({
          notificationMessage: 'Edited',
          expectedVersion: Number(r.body.version),
        })
        .expect(200);
      expect(
        (
          await db.raw(
            'SELECT public.lapse_event_finish(?,?,?,NULL,NULL) AS finished',
            [r.body.id, batch.lease, batch.generation],
          )
        ).rows[0].finished,
      ).toBe(false);
      expect(
        await db('user_items').where('id', r.body.id).first(),
      ).toMatchObject({ expiry_date: null, schedule_revision: 1 });
    });
    it('pages every eligible device with a stable cutoff and skips idle future pointers', async () => {
      const start = new Date(Date.now() - 60000);
      const r = await auth('post', '/v2/user-items')
        .send({
          ...eventBody(),
          repeatMode: 'ONCE',
          event: {
            startDate: start.toISOString().slice(0, 10),
            startTime: start.toISOString().slice(11, 16),
            timezone: 'UTC',
            allDay: false,
          },
        })
        .expect(201);
      for (let n = 0; n < 7; n++) {
        const id = randomUUID();
        await db.raw(
          'SELECT public.lapse_push_register_v2(?,?,?,?,?::jsonb,?)',
          [
            userId,
            id,
            'ExpoPushToken[page_' + n + ']',
            true,
            JSON.stringify({
              enabled: true,
              offsets: [7],
              hour: 9,
              timezone: 'UTC',
            }),
            0,
          ],
        );
        await db.raw('SELECT public.lapse_push_handoff(?,?,0,true)', [
          userId,
          id,
        ]);
      }
      await db('notification_item_preferences')
        .whereNot('item_id', r.body.id)
        .update({ next_due_at: null });
      const first = (await db.raw('SELECT public.lapse_event_batch() AS batch'))
        .rows[0].batch;
      expect(first.devices).toHaveLength(5);
      expect(first.moreDevices).toBe(true);
      await db.raw('SELECT public.lapse_event_finish(?,?,?,NULL,?::jsonb)', [
        r.body.id,
        first.lease,
        first.generation,
        JSON.stringify({
          cutoff: first.cutoff,
          deviceAfter: first.devices.at(-1).id,
          retryAt: null,
        }),
      ]);
      const last = (await db.raw('SELECT public.lapse_event_batch() AS batch'))
        .rows[0].batch;
      expect(last.cutoff).toBe(first.cutoff);
      expect(last.devices).toHaveLength(3);
      expect(last.moreDevices).toBe(false);
      expect(
        new Set([...first.devices, ...last.devices].map((d) => d.id)).size,
      ).toBe(8);
      const future = new Date(Date.now() + 86400000);
      await db.raw('SELECT public.lapse_event_finish(?,?,?,?,NULL)', [
        r.body.id,
        last.lease,
        last.generation,
        future,
      ]);
      await db('notification_preferences')
        .where('user_id', userId)
        .update({ next_check_at: future });
      expect(
        (await db.raw('SELECT public.lapse_event_batch() AS batch')).rows[0]
          .batch,
      ).toBeNull();
      expect(
        (await db.raw('SELECT public.lapse_notification_work_due() AS due'))
          .rows[0].due,
      ).toBe(false);
      const plan = (
        await db.raw(
          'EXPLAIN SELECT item_id FROM public.notification_item_preferences WHERE next_due_at<=now() ORDER BY next_due_at,item_id LIMIT 1',
        )
      ).rows
        .map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN'])
        .join(' ');
      expect(plan).toContain('lapse_event_due');
    });
    it('retains pending delivery history during bounded cleanup', async () => {
      const ids = [randomUUID(), randomUUID()];
      await db('notification_inbox').insert(
        ids.map((id) => ({
          id,
          user_id: userId,
          title: 'Old',
          body: 'Old',
          created_at: new Date(Date.now() - 91 * 86400000),
        })),
      );
      await db('notification_attempts').insert({
        reminder_id: ids[0],
        device_id: device,
        state: 'accepted',
      });
      const workDue = async () =>
        (await db.raw('SELECT public.lapse_notification_work_due() AS due'))
          .rows[0].due;
      expect(await workDue()).toBe(true);
      await db.raw('SELECT public.lapse_notification_cleanup()');
      expect(
        await db('notification_inbox').where('id', ids[0]).first(),
      ).toBeTruthy();
      expect(
        await db('notification_inbox').where('id', ids[1]).first(),
      ).toBeUndefined();
      expect(await workDue()).toBe(false);
    });
    it('avoids writes for unchanged account defaults and recalculates when event defaults change', async () => {
      const before = await db('notification_preferences')
        .where({ user_id: userId })
        .first();
      const eventBefore = await db('notification_item_preferences')
        .where({ item_id: eventId })
        .first();
      const value = {
        enabled: before.enabled,
        offsets: before.offsets,
        hour: before.hour,
        timezone: before.timezone,
        event_timed_offsets_minutes: before.event_timed_offsets_minutes,
        event_all_day_offsets_days: before.event_all_day_offsets_days,
      };
      const save = async (preferences: typeof value) =>
        (
          await db.raw(
            'SELECT public.lapse_save_reminder_preferences(?,?::jsonb) AS changed',
            [userId, JSON.stringify(preferences)],
          )
        ).rows[0].changed;
      expect(await save(value)).toBe(false);
      expect(await save({ ...value, event_timed_offsets_minutes: [20] })).toBe(
        true,
      );
      expect(await save({ ...value, event_timed_offsets_minutes: [20] })).toBe(
        false,
      );
      const after = await db('notification_preferences')
        .where({ user_id: userId })
        .first();
      const eventAfter = await db('notification_item_preferences')
        .where({ item_id: eventId })
        .first();
      expect(after.offsets).toEqual(before.offsets);
      expect(after.next_check_at).toEqual(before.next_check_at);
      expect(eventAfter.cache_generation).not.toEqual(
        eventBefore.cache_generation,
      );
    });
  },
);
