import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  createHash,
} from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import knex, { type Knex } from 'knex';
import request, { type Response, type Test as HttpTest } from 'supertest';
import { AuthModule } from '../src/auth/auth.module.js';
import { UserItemsModule } from '../src/user-items/user-items.module.js';
import { DATABASE } from '../src/database/database.js';
import { DatabaseExceptionFilter } from '../src/database/database-exception.filter.js';
import {
  integrationConfig,
  AUDIENCE,
  hash,
} from '../src/integrations/config.js';
import { limitIntegrationRequests } from '../src/integrations/http.js';
import { IntegrationModule } from '../src/integrations/integration.module.js';
import { INTEGRATION_CONFIG } from '../src/integrations/oauth.service.js';

describe.skipIf(process.env.RUN_LAPSE_INTEGRATION_TESTS !== '1')(
  'Lapse delegated HTTPS API',
  () => {
    const client = 'jarvis-local-test';
    const clientSecret = randomBytes(32).toString('base64url');
    const callback = 'https://jarvis.example.test/callback';
    const state = randomBytes(24).toString('base64url');
    const password = 'Test-fixture-password-31';
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const signingPem = privateKey.export({ format: 'pem', type: 'pkcs8' });
    const config = integrationConfig({
      LAPSE_INTEGRATION_ISSUER: 'https://127.0.0.1',
      LAPSE_INTEGRATION_PRIVATE_KEY: Buffer.from(signingPem).toString('base64'),
    })!;
    let db: Knex;
    let app: INestApplication;
    let directory: string;
    let cert: Buffer;

    beforeAll(async () => {
      const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = process.env;
      const integrationDatabase = process.env.LAPSE_INTEGRATION_TEST_DB ?? '';
      if (
        DB_HOST !== '127.0.0.1' ||
        DB_PORT !== '55432' ||
        integrationDatabase === DB_NAME ||
        !/^lapse_events_test_[a-f0-9]{12}$/u.test(integrationDatabase)
      ) {
        throw new Error(
          'The integration suite requires a disposable loopback database created by scripts/test-local-db.mjs',
        );
      }
      directory = mkdtempSync(join(tmpdir(), 'lapse-oauth-'));
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-keyout',
          join(directory, 'key.pem'),
          '-out',
          join(directory, 'cert.pem'),
          '-subj',
          '/CN=127.0.0.1',
          '-addext',
          'subjectAltName=IP:127.0.0.1',
        ],
        { stdio: 'ignore' },
      );
      cert = readFileSync(join(directory, 'cert.pem'));
      db = knex({
        client: 'pg',
        connection: {
          host: DB_HOST,
          port: Number(DB_PORT),
          database: integrationDatabase,
          user: DB_USER,
          password: DB_PASSWORD,
        },
        pool: { min: 0, max: 8 },
      });
      await db('lapse_integration_clients')
        .insert({
          id: client,
          name: 'JARVIS local fixture',
          secret_digest: hash(clientSecret),
          redirect_uri: callback,
        })
        .onConflict('id')
        .merge();
      // Fixture-only reset keeps repeated local test runs independent.
      await db('lapse_integration_rate_limits').delete();
      const module = await Test.createTestingModule({
        imports: [AuthModule, IntegrationModule, UserItemsModule],
      })
        .overrideProvider(DATABASE)
        .useValue(db)
        .overrideProvider(INTEGRATION_CONFIG)
        .useValue(config)
        .compile();
      app = module.createNestApplication({
        httpsOptions: { cert, key: readFileSync(join(directory, 'key.pem')) },
        logger: false,
      });
      limitIntegrationRequests(app);
      app.useGlobalFilters(new DatabaseExceptionFilter());
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      await app.listen(0, '127.0.0.1');
      config.issuer =
        'https://127.0.0.1:' +
        (app.getHttpServer().address() as AddressInfo).port;
    });

    afterAll(async () => {
      await app?.close();
      await db?.destroy();
      if (directory) rmSync(directory, { recursive: true, force: true });
    });

    const api = () => request(config.issuer);
    const tls = (test: HttpTest) => test.ca(cert);
    const requestGrant = (fields: Record<string, string> = {}) =>
      tls(
        api()
          .get('/oauth/authorize')
          .query({
            client_id: client,
            redirect_uri: callback,
            state,
            scope: 'items:read',
            response_type: 'code',
            resource: AUDIENCE,
            code_challenge: challenge,
            code_challenge_method: 'S256',
            ...fields,
          }),
      );
    const formCookie = (response: Response) => {
      const raw = response.headers['set-cookie'][0] as string;
      expect(raw).toMatch(
        /^__Host-lapse-integration=.*; Path=\/;.*HttpOnly; Secure; SameSite=Strict$/,
      );
      return raw.split(';')[0];
    };
    const csrf = (response: Response) => {
      const field = /name="csrf" value="([a-f0-9]{64})"/u.exec(response.text);
      if (!field) throw new Error('Missing synthetic CSRF field');
      return field[1];
    };
    const browserPost = (
      path: string,
      cookie: string,
      fields: Record<string, string>,
      origin = config.issuer,
    ) =>
      tls(
        api()
          .post(path)
          .set('Cookie', cookie)
          .set('Origin', origin)
          .type('form')
          .send(fields),
      );
    const basic = (test: HttpTest, value = clientSecret) =>
      test.auth(client, value);
    const exchange = (
      code: string,
      fields: Record<string, string> = {},
      value = clientSecret,
    ) =>
      tls(
        basic(api().post('/oauth/token'), value)
          .type('form')
          .send({
            grant_type: 'authorization_code',
            code,
            code_verifier: verifier,
            redirect_uri: callback,
            ...fields,
          }),
      );
    const refresh = (
      refreshToken: string,
      fields: Record<string, string> = {},
    ) =>
      tls(
        basic(api().post('/oauth/token'))
          .type('form')
          .send({
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
            ...fields,
          }),
      );
    const resource = (path: string, token: string) =>
      tls(
        api()
          .get('/integrations/v1/' + path)
          .set('Authorization', 'Bearer ' + token),
      );

    async function account() {
      const email = randomUUID() + '@example.test';
      const [user] = await db('master_users')
        .insert({
          name: 'A synthetic Lapse account',
          email,
          password: await import('argon2').then((argon2) =>
            argon2.hash(password),
          ),
          timezone: 'Asia/Bangkok',
        })
        .returning('id');
      return { id: user.id as string, email };
    }

    async function consent(email: string, decision = 'allow') {
      const login = await requestGrant().expect(200);
      expect(login.headers['content-security-policy']).toContain(
        "frame-ancestors 'none'",
      );
      expect(login.headers['cache-control']).toBe('no-store');
      const signIn = await browserPost(
        '/oauth/authorize/login',
        formCookie(login),
        { email, password, csrf: csrf(login) },
      ).expect(200);
      expect(signIn.text).toContain('Allow read access');
      expect(formCookie(signIn)).not.toBe(formCookie(login));
      const result = await browserPost(
        '/oauth/authorize/decision',
        formCookie(signIn),
        { csrf: csrf(signIn), decision },
      ).expect(303);
      expect(result.text).toBe('');
      const redirect = new URL(result.headers.location);
      expect(redirect.origin + redirect.pathname).toBe(callback);
      expect(redirect.searchParams.get('state')).toBe(state);
      expect(redirect.searchParams.get('iss')).toBe(config.issuer);
      return redirect;
    }

    async function link(email: string) {
      const code = (await consent(email)).searchParams.get('code');
      if (!code) throw new Error('Missing synthetic authorization code');
      const response = await exchange(code).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({
        expires_in: 600,
        token_type: 'Bearer',
        scope: 'items:read',
      });
      return {
        code,
        access: response.body.access_token as string,
        refresh: response.body.refresh_token as string,
      };
    }

    it('serves OAuth on the configured Vercel HTTPS origin and retains per-client IP limits', async () => {
      const settings = integrationConfig({
        LAPSE_INTEGRATION_PRIVATE_KEY:
          Buffer.from(signingPem).toString('base64'),
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        VERCEL_BRANCH_URL: new URL(config.issuer).host,
      });
      expect(settings).toMatchObject({ vercel: true, issuer: config.issuer });
      const host = new URL(config.issuer).host;
      // Express receives plain HTTP once the managed ingress terminates TLS.
      const upstream = request(app.getHttpAdapter().getInstance());
      const metadata = (protocol: string, requestHost = host) =>
        upstream
          .get('/.well-known/oauth-authorization-server')
          .set('Host', requestHost)
          .set('X-Forwarded-Host', host)
          .set('X-Forwarded-Proto', protocol);
      await metadata('https').expect(400);
      config.vercel = true;
      try {
        await metadata('https').expect(200);
        await metadata('http').expect(400);
        await metadata('https,http').expect(400);
        await metadata('https', 'other-preview.example.test').expect(400);
        const ip = '192.0.2.7';
        await upstream
          .post('/oauth/token')
          .set('Host', host)
          .set('X-Forwarded-Proto', 'https')
          .set('X-Vercel-Forwarded-For', ip)
          .type('form')
          .send({ grant_type: 'refresh_token' })
          .expect(401, { error: 'invalid_client' });
        expect(
          await db('lapse_integration_rate_limits')
            .where({ bucket: hash('token:' + ip) })
            .first('hits'),
        ).toEqual({ hits: 1 });
      } finally {
        config.vercel = false;
      }
    });

    it('publishes discovery metadata, rejects altered callbacks and unauthorized scope, and protects consent against CSRF', async () => {
      const meta = await tls(
        api().get('/.well-known/oauth-authorization-server'),
      ).expect(200);
      expect(meta.body).toMatchObject({
        issuer: config.issuer,
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic'],
      });
      const keys = await tls(api().get('/.well-known/jwks.json')).expect(200);
      expect(keys.body.keys[0]).toMatchObject({
        use: 'sig',
        kid: config.kid,
        alg: 'RS256',
      });
      expect(keys.body.keys[0]).not.toHaveProperty('d');
      for (const redirect_uri of [
        callback + '/',
        callback + '?unexpected=1',
        callback.replace('https:', 'http:'),
      ]) {
        const result = await requestGrant({ redirect_uri }).expect(400);
        expect(result.headers.location).toBeUndefined();
      }
      await requestGrant({ code_challenge_method: 'plain' }).expect(400);
      await requestGrant({ scope: 'items:create' }).expect(400, {
        error: 'invalid_scope',
      });
      const user = await account();
      const login = await requestGrant().expect(200);
      const fields = { csrf: csrf(login), email: user.email, password };
      await browserPost(
        '/oauth/authorize/login',
        formCookie(login),
        fields,
        'https://other.example.test',
      ).expect(403);
      await browserPost('/oauth/authorize/login', formCookie(login), {
        ...fields,
        csrf: 'wrong',
      }).expect(403);
      const screen = await browserPost(
        '/oauth/authorize/login',
        formCookie(login),
        fields,
      ).expect(200);
      await browserPost('/oauth/authorize/decision', formCookie(login), {
        csrf: csrf(login),
        decision: 'allow',
      }).expect(400);
      await browserPost('/oauth/authorize/decision', formCookie(screen), {
        csrf: csrf(screen),
        decision: 'deny',
      }).expect(303);
      await browserPost('/oauth/authorize/decision', formCookie(screen), {
        csrf: csrf(screen),
        decision: 'allow',
      }).expect(400);
    });

    it('verifies confidential client, PKCE, exact callback, code expiry and replay without storing reusable secrets', async () => {
      const user = await account();
      const first = (await consent(user.email)).searchParams.get('code')!;
      expect(
        await db('lapse_integration_codes').where({ digest: first }).first(),
      ).toBeUndefined();
      const stored = await db('lapse_integration_codes')
        .where({ digest: hash(first) })
        .first();
      expect(
        stored.expires_at.getTime() - stored.created_at.getTime(),
      ).toBeLessThanOrEqual(90_100);
      await exchange(first, {}, randomBytes(32).toString('base64url')).expect(
        401,
        { error: 'invalid_client' },
      );
      await exchange(first, {
        code_verifier: randomBytes(32).toString('base64url'),
      }).expect(400, { error: 'invalid_grant' });
      await exchange(first).expect(400, { error: 'invalid_grant' });
      const wrongRedirect = (await consent(user.email)).searchParams.get(
        'code',
      )!;
      await exchange(wrongRedirect, { redirect_uri: callback + '/' }).expect(
        400,
      );
      const expired = (await consent(user.email)).searchParams.get('code')!;
      await db('lapse_integration_codes')
        .where({ digest: hash(expired) })
        .update({ expires_at: new Date(0) });
      await exchange(expired).expect(400);
      const linked = await link(user.email);
      expect(
        await db('lapse_integration_refresh')
          .where({ digest: linked.refresh })
          .first(),
      ).toBeUndefined();
      expect(
        await db('lapse_integration_refresh')
          .where({ digest: hash(linked.refresh) })
          .first(),
      ).toBeDefined();
      const identity = await resource('identity', linked.access).expect(200);
      expect(identity.body).toEqual({
        subject: expect.any(String),
        issuer: config.issuer,
      });
      await exchange(linked.code).expect(400, { error: 'invalid_grant' });
      await resource('identity', linked.access).expect(401);
    });

    it('separates audience, issuer, scope, expiry, and ordinary Lapse session permissions', async () => {
      const user = await account();
      const { access } = await link(user.email);
      const jwt = new JwtService();
      const decoded = jwt.decode<Record<string, unknown>>(access);
      const sign = (claims: Record<string, unknown>) =>
        jwt.sign(
          { ...decoded, ...claims },
          {
            algorithm: 'RS256',
            privateKey: signingPem,
            header: { alg: 'RS256', kid: config.kid, typ: 'at+jwt' },
          },
        );
      for (const claims of [
        { aud: 'urn:unapproved' },
        { iss: 'https://other.example.test' },
        { scope: 'items:create' },
        { client_id: 'different-client' },
        { exp: Number(decoded.iat) + 601 },
        { exp: Number(decoded.iat) - 1 },
      ]) {
        await resource('identity', sign(claims)).expect(401);
      }
      await tls(
        api()
          .get('/auth/me')
          .set('Authorization', 'Bearer ' + access),
      ).expect(401);
      const ordinary = await tls(
        api().post('/auth/login').send({ email: user.email, password }),
      ).expect(201);
      await tls(
        api()
          .get('/auth/me')
          .set('Authorization', 'Bearer ' + ordinary.body.accessToken),
      ).expect(200);
      await resource('identity', ordinary.body.accessToken).expect(401);
      expect(
        await db
          .raw(
            "select has_table_privilege('service_role','public.lapse_integration_refresh','SELECT') as granted",
          )
          .then((result) => result.rows[0].granted),
      ).toBe(false);
    });

    it('rotates refresh tokens, detects concurrent replay and revokes the surviving family', async () => {
      const user = await account();
      const first = await link(user.email);
      const second = await refresh(first.refresh).expect(200);
      expect(second.body.refresh_token).not.toBe(first.refresh);
      await refresh(second.body.refresh_token, { scope: 'items:renew' }).expect(
        400,
        { error: 'invalid_scope' },
      );
      const attempts = await Promise.all([
        refresh(second.body.refresh_token),
        refresh(second.body.refresh_token),
      ]);
      expect(
        attempts.map((response) => response.status).sort((a, b) => a - b),
      ).toEqual([200, 400]);
      const success = attempts.find((response) => response.status === 200);
      await resource('identity', success!.body.access_token).expect(401);
      await refresh(success!.body.refresh_token).expect(400, {
        error: 'invalid_grant',
      });
    });

    it('returns only owned items, applies date-only domain rules, and bounds item and catalog pages', async () => {
      const user = await account();
      const another = await account();
      const [category] = await db('master_categories')
        .insert({ name: 'Fixtures' })
        .returning('id');
      const [inactive] = await db('master_categories')
        .insert({ name: 'Inactive fixture', is_active: false })
        .returning('id');
      const [events] = await db('master_categories')
        .insert({ name: 'Events-only fixture' })
        .returning('id');
      await db('master_category_item_types').insert([
        { mc_id: category.id, item_kind: 'EXPIRATION' },
        { mc_id: inactive.id, item_kind: 'EXPIRATION' },
        { mc_id: events.id, item_kind: 'EVENT' },
      ]);
      const templates = await db('master_items')
        .insert([
          { name: 'Active fixture', mc_id: category.id },
          { name: 'Hidden fixture', is_active: false, mc_id: category.id },
          { name: 'Inactive parent fixture', mc_id: inactive.id },
          { name: 'Event template fixture', mc_id: events.id },
        ])
        .returning(['id', 'mc_id']);
      await db('master_item_templates').insert(
        templates.map((template) => ({
          mi_id: template.id,
          mc_id: template.mc_id,
          item_kind: template.mc_id === events.id ? 'EVENT' : 'EXPIRATION',
          template_key: 'oauth-fixture-' + template.id,
        })),
      );
      const ordinary = await tls(
        api().post('/auth/login').send({ email: user.email, password }),
      ).expect(201);
      const bearer = 'Bearer ' + ordinary.body.accessToken;
      const createdEvent = await tls(
        api()
          .post('/v2/user-items')
          .set('Authorization', bearer)
          .send({
            itemKind: 'EVENT',
            mcId: events.id,
            itemName: 'Private fixture event',
            repeatMode: 'ONCE',
            event: {
              startDate: '2032-02-29',
              startTime: '13:00',
              allDay: false,
              timezone: 'Asia/Jakarta',
              location: 'Synthetic private location',
              meetingUrl: 'https://example.test/private-meeting',
            },
          }),
      ).expect(201);
      await tls(
        api().get('/v2/user-items?kind=EVENT').set('Authorization', bearer),
      )
        .expect(200)
        .expect((response) =>
          expect(
            response.body.data.map((row: { id: string }) => row.id),
          ).toContain(createdEvent.body.id),
        );
      const item = {
        user_id: user.id,
        mc_id: category.id,
        item_name: 'Monthly',
      };
      const [monthly, manual, other, never] = await db('user_items')
        .insert([
          {
            ...item,
            expiry_type: 'RECURRING',
            expiry_date: '2032-01-31',
            recurrence_years: 0,
            recurrence_months: 1,
            recurrence_days: 0,
            renewal_mode: 'AUTOMATIC',
            renewed_through: null,
          },
          {
            ...item,
            item_name: 'Manual',
            expiry_type: 'RECURRING',
            expiry_date: '2032-01-31',
            recurrence_years: 0,
            recurrence_months: 1,
            recurrence_days: 0,
            renewal_mode: 'MANUAL',
            renewed_through: '2032-02-29',
          },
          {
            ...item,
            item_name: 'Other account',
            user_id: another.id,
            expiry_type: 'ONCE',
            expiry_date: '2032-02-29',
            recurrence_years: null,
            recurrence_months: null,
            recurrence_days: null,
            renewal_mode: null,
            renewed_through: null,
          },
          {
            ...item,
            item_name: 'No end date',
            expiry_type: 'NEVER',
            expiry_date: null,
            recurrence_years: null,
            recurrence_months: null,
            recurrence_days: null,
            renewal_mode: null,
            renewed_through: null,
          },
        ])
        .returning('id');
      await db('user_items').insert(
        Array.from({ length: 20 }, (_, index) => ({
          ...item,
          item_name: 'Single fixture ' + index,
          expiry_type: 'ONCE',
          expiry_date: '2032-07-01',
        })),
      );
      const { access } = await link(user.email);
      await resource('items/' + other.id, access).expect(404);
      await resource('items/' + createdEvent.body.id, access).expect(404);
      await resource('items?categoryId=' + events.id, access).expect(200, {
        items: [],
        nextCursor: null,
      });
      await resource('master-items?categoryId=' + events.id, access).expect(
        200,
        { items: [], nextCursor: null },
      );
      await resource('master-items?categoryId=' + inactive.id, access).expect(
        200,
        { items: [], nextCursor: null },
      );

      await resource('items/' + never.id, access)
        .expect(200)
        .expect((response) =>
          expect(response.body).toMatchObject({
            effectiveExpiryDate: null,
            expiryType: 'NEVER',
          }),
        );
      const hits = await resource(
        'items?from=2032-02-29&to=2032-02-29&timezone=Asia%2FBangkok&categoryId=' +
          category.id,
        access,
      ).expect(200);
      expect(
        (hits.body.items as { id: string }[])
          .map((row) => row.id)
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual([monthly.id, manual.id].sort((a, b) => a.localeCompare(b)));
      expect(hits.body.items[0]).toMatchObject({
        effectiveExpiryDate: '2032-02-29',
        categoryId: category.id,
      });
      expect(hits.body.items[0]).not.toHaveProperty('user_id');
      await resource('items?from=2032-01-01&to=2032-04-03', access).expect(400);
      await resource('items?timezone=Invalid%2FZone', access).expect(400);
      await resource('items?from=2032-02-31&to=2032-03-02', access).expect(400);
      await resource('items?limit=21', access).expect(400);
      await resource('items?limit=1&limit=2', access).expect(400);
      await resource('items?from=2032-01-01&to=2032-04-02', access).expect(200);
      const first = await resource('items?limit=20', access).expect(200);
      expect(first.body.items).toHaveLength(20);
      const last = await resource(
        'items?cursor=' + first.body.nextCursor,
        access,
      ).expect(200);
      expect(last.body.items).toHaveLength(3);
      expect(last.body.nextCursor).toBeNull();
      const cats = await resource('categories?limit=1', access).expect(200);
      expect(cats.body.items).toHaveLength(1);
      expect(cats.body.nextCursor).toEqual(expect.any(String));
      const visibleCategories = await resource(
        'categories?limit=20',
        access,
      ).expect(200);
      expect(
        visibleCategories.body.items.some(
          (item: { id: number }) => item.id === events.id,
        ),
      ).toBe(false);
      const masters = await resource(
        'master-items?categoryId=' + category.id,
        access,
      ).expect(200);
      expect(masters.body.items).toEqual([
        {
          id: expect.any(Number),
          name: 'Active fixture',
          categoryId: category.id,
        },
      ]);
      await tls(
        api().post('/integrations/v1/items').type('form').send({}),
      ).expect(404);
    });

    it('revokes user grants without revoking ordinary sessions, preserves subject on relink, and rechecks account state', async () => {
      const user = await account();
      const first = await link(user.email);
      const prior = await resource('identity', first.access).expect(200);
      const login = await tls(api().get('/account/connections')).expect(200);
      const signed = await browserPost(
        '/account/connections/login',
        formCookie(login),
        { email: user.email, password, csrf: csrf(login) },
      ).expect(303);
      const listed = await tls(
        api().get('/account/connections').set('Cookie', formCookie(signed)),
      ).expect(200);
      expect(listed.text).toContain('JARVIS local fixture');
      expect(listed.text).not.toContain(first.refresh);
      const grant = /name="grant" value="([a-f0-9-]+)"/u.exec(listed.text)![1];
      const otherUser = await account();
      const other = await link(otherUser.email);
      const otherGrant = new JwtService().decode<{ grant_id: string }>(
        other.access,
      ).grant_id;
      await browserPost('/account/connections/revoke', formCookie(signed), {
        csrf: csrf(listed),
        grant: otherGrant,
      }).expect(303);
      await resource('identity', other.access).expect(200);
      const ordinary = await tls(
        api().post('/auth/login').send({ email: user.email, password }),
      ).expect(201);
      await browserPost('/account/connections/revoke', formCookie(signed), {
        csrf: csrf(listed),
        grant,
      }).expect(303);
      await resource('identity', first.access).expect(401);
      await tls(
        api()
          .get('/auth/me')
          .set('Authorization', 'Bearer ' + ordinary.body.accessToken),
      ).expect(200);
      const second = await link(user.email);
      expect(
        (await resource('identity', second.access).expect(200)).body,
      ).toEqual(prior.body);
      await db('master_users')
        .where({ id: user.id })
        .update({ is_active: false });
      await resource('identity', second.access).expect(401);
      await db('master_users')
        .where({ id: user.id })
        .update({ is_active: true });
      await refresh(second.refresh).expect(400);
      const third = await link(user.email);
      await db('master_users')
        .where({ id: user.id })
        .increment('token_version');
      await resource('identity', third.access).expect(401);
      await refresh(third.refresh).expect(400);
      const revoke = (token: string) =>
        tls(basic(api().post('/oauth/revoke')).type('form').send({ token }));
      await revoke(other.refresh).expect(200);
      await revoke(other.refresh).expect(200);
      await resource('identity', other.access).expect(401);
    });
  },
);
