import { timingSafeEqual } from 'node:crypto';
import {
  Controller,
  Get,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { AuthService } from '../auth/auth.service.js';
import { DATABASE } from '../database/database.js';
import {
  AUDIENCE,
  clientId,
  hash,
  httpsRequest,
  httpsUrl,
  integrationPeer,
  opaque,
  itemScopes,
  permits,
  privateHeaders,
  type ItemScope,
  uuid,
} from './config.js';
import {
  IntegrationOAuth,
  oauthError,
  secret,
  type ClientRow,
} from './oauth.service.js';
import { form, strings } from './http.js';

type RequestGrant = {
  client: string;
  redirect: string;
  state: string;
  challenge: string;
  revision: string;
  scope: string;
};
type Interaction = {
  id: string;
  purpose: 'authorize' | 'manage';
  authorization: RequestGrant | null;
  cookie_digest: string;
  user_id: string | null;
  account_version: number | null;
  expires_at: Date;
};
type ListedGrant = {
  id: string;
  name: string;
  created_at: Date;
  scope: string;
  resource_version: number;
};
const scopeDescriptions: Record<ItemScope, string> = {
  'items:read':
    'Read expirations and events, including schedules, notes, locations, meeting links and notification messages.',
  'items:create': 'Create expirations and events, including their reminders.',
  'items:update':
    'Edit or renew owned items and change recurrence, notes, reminders and notification messages.',
  'items:delete': 'Delete owned items and cancel their future reminders.',
};
const cookieName = '__Host-lapse-integration';
const cookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict' as const,
  path: '/',
};
const life = 5 * 60 * 1000;
const browserError = () => oauthError('invalid_request');

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!,
  );
const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${escape(value)}">`;
const safeCookie = (req: Request) => {
  const matches = (req.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + '='));
  const value = matches[0]?.slice(cookieName.length + 1) ?? '';
  return matches.length === 1 && opaque.test(value) ? value : '';
};

function render(
  res: Response,
  title: string,
  content: string,
  {
    status = 200,
    callbackOrigin,
  }: { status?: number; callbackOrigin?: string } = {},
) {
  const nonce = secret();
  // Chromium applies form-action to redirects after a form submission.
  const formAction = callbackOrigin ? `'self' ${callbackOrigin}` : "'self'";
  privateHeaders(res);
  res
    .status(status)
    .set({
      // A same-origin form POST needs to send its Origin for verifiedForm().
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action ${formAction}; base-uri 'none'; frame-ancestors 'none'`,
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    })
    .type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · Lapse</title><style nonce="${nonce}">
:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif;color:#232723;background:#f8f7ef}
body{margin:0;padding:48px 20px}main{max-width:480px;margin:0 auto}p{margin:0 0 20px}
.brand{font-weight:750;letter-spacing:.13em;color:#526c49;margin-bottom:22px}
h1{font:normal clamp(2rem,8vw,3rem)/1.08 Georgia,serif;margin:0 0 16px}h2{font-size:1.05rem;margin:0 0 4px}
label{display:block;font-weight:650;margin:12px 0 4px}input:not([type=hidden]){box-sizing:border-box;width:100%;font:inherit;color:inherit;background:transparent;border:1px solid #737e70;border-radius:9px;padding:10px}
button{font:inherit;font-weight:700;color:#fff;background:#405b38;border:1px solid #405b38;padding:10px 16px;min-height:44px;border-radius:9px;cursor:pointer}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}.quiet{color:inherit;background:transparent;border-color:#737e70}
article{border-top:1px solid #b5bcae;padding:18px 0}small{display:block;margin-bottom:12px}.error{color:#a23429}
:focus-visible{outline:3px solid #628f50;outline-offset:3px}
@media(prefers-color-scheme:dark){:root{background:#191c18;color:#eeefe8}.brand{color:#b8d4a9}.error{color:#ffb8ad}article{border-color:#536052}}
</style></head><body><main><p class="brand">LAPSE</p><h1>${escape(title)}</h1>${content}</main></body></html>`);
}

@Controller()
export class IntegrationBrowser {
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    private readonly oauth: IntegrationOAuth,
    private readonly auth: AuthService,
  ) {}

  private secure(req: Request, res: Response) {
    privateHeaders(res);
    if (!httpsRequest(req, this.oauth.settings)) throw browserError();
  }

  private async inspect(
    db: Knex,
    cookie: string,
    purpose: Interaction['purpose'],
    lock = false,
  ) {
    if (!cookie) return;
    const query = db<Interaction>('lapse_integration_interactions')
      .where({ cookie_digest: hash(cookie), purpose })
      .where('expires_at', '>', db.fn.now());
    if (lock) query.forUpdate();
    return query.first();
  }

  private async start(
    res: Response,
    purpose: Interaction['purpose'],
    authorization?: RequestGrant,
  ) {
    const cookie = secret();
    await this.db('lapse_integration_interactions').insert({
      cookie_digest: hash(cookie),
      purpose,
      authorization: authorization ?? null,
      expires_at: new Date(Date.now() + life),
    });
    res.cookie(cookieName, cookie, { ...cookieOptions, maxAge: life });
    return cookie;
  }

  private verifiedForm(req: Request, res: Response, keys: string[]) {
    this.secure(req, res);
    if (req.get('origin') !== this.oauth.settings.issuer)
      throw oauthError('invalid_request', 403);
    const body = form(req, keys);
    const cookie = safeCookie(req);
    const expected = Buffer.from(this.oauth.csrf(cookie));
    const got = Buffer.from(body.csrf ?? '');
    if (
      !cookie ||
      got.length !== expected.length ||
      !timingSafeEqual(got, expected)
    )
      throw oauthError('invalid_request', 403);
    return { body, cookie };
  }

  private loginPage(
    res: Response,
    purpose: Interaction['purpose'],
    cookie: string,
    name?: string,
    failed = false,
  ) {
    const action =
      purpose === 'authorize'
        ? '/oauth/authorize/login'
        : '/account/connections/login';
    const purposeText = name
      ? `Sign in to review the access requested by <strong>${escape(name)}</strong>.`
      : 'Sign in to review apps you have authorized.';
    render(
      res,
      'Sign in to Lapse',
      `<p>${purposeText} Enter your Lapse credentials here on Lapse.</p>
      ${failed ? '<p class="error" role="alert">Invalid email or password.</p>' : ''}
      <form method="post" action="${action}">${hidden('csrf', this.oauth.csrf(cookie))}
      <label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="username" maxlength="254" required>
      <label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="128" required>
      <div class="actions"><button type="submit">Sign in</button></div></form>`,
      { status: failed ? 401 : 200 },
    );
  }

  private async registered(
    db: Knex,
    authorization: Pick<RequestGrant, 'client' | 'redirect'> & {
      revision?: string;
    },
    lock = false,
  ) {
    const client = await this.oauth.client(db, authorization.client, lock);
    if (
      !client ||
      client.redirect_uri !== authorization.redirect ||
      (authorization.revision && client.revision !== authorization.revision)
    )
      throw browserError();
    return client;
  }

  @Get('oauth/authorize')
  async authorize(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate(res, 'browser:' + peer, 30);
    if (req.originalUrl.length > 2048) throw browserError();
    const query = strings(req.query, [
      'client_id',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
      'code_challenge',
      'code_challenge_method',
      'resource',
    ]);
    const {
      client_id,
      redirect_uri,
      response_type,
      scope,
      state,
      code_challenge,
      code_challenge_method,
      resource,
    } = query;
    if (
      !clientId.test(client_id ?? '') ||
      !redirect_uri ||
      !/^[A-Za-z0-9_-]{22,256}$/u.test(state ?? '') ||
      !opaque.test(code_challenge ?? '') ||
      code_challenge_method !== 'S256'
    )
      throw browserError();
    try {
      httpsUrl(redirect_uri);
    } catch {
      throw browserError();
    }
    const authorization = {
      client: client_id,
      redirect: redirect_uri,
      state,
      challenge: code_challenge,
    };
    const client = await this.registered(this.db, authorization);
    if (response_type !== 'code') throw oauthError('unsupported_response_type');
    const requested = itemScopes(scope);
    if (!requested || !permits(client.allowed_scope, requested))
      throw oauthError('invalid_scope');
    if (resource !== undefined && resource !== AUDIENCE)
      throw oauthError('invalid_target');
    this.loginPage(
      res,
      'authorize',
      await this.start(res, 'authorize', {
        ...authorization,
        revision: client.revision,
        scope: requested.join(' '),
      }),
      client.name,
    );
  }

  private async login(
    req: Request,
    res: Response,
    purpose: Interaction['purpose'],
  ) {
    const { cookie, body } = this.verifiedForm(req, res, [
      'csrf',
      'email',
      'password',
    ]);
    const email = body.email?.trim().toLowerCase() ?? '';
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ||
      email.length > 254 ||
      !body.password ||
      body.password.length > 128
    )
      throw browserError();
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate(res, 'browser-login:' + peer, 15, 900);
    await this.oauth.rate(res, 'browser-account:' + email, 5, 900);
    let client: ClientRow | undefined;
    let requested: ItemScope[] | null = null;
    const rotated = secret();
    try {
      await this.db.transaction(async (tx) => {
        const flow = await this.inspect(tx, cookie, purpose, true);
        if (!flow || flow.user_id) throw browserError();
        if (flow.authorization) {
          client = await this.registered(tx, flow.authorization, true);
          requested = itemScopes(flow.authorization.scope);
          if (!requested || !permits(client.allowed_scope, requested))
            throw browserError();
        }
        const user = await this.auth.verifyCredentials(
          { email, password: body.password },
          tx,
        );
        await tx('lapse_integration_interactions')
          .where({ id: flow.id })
          .update({
            cookie_digest: hash(rotated),
            user_id: user.id,
            account_version: user.token_version,
            expires_at: new Date(Date.now() + life),
          });
      });
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      this.loginPage(res, purpose, cookie, client?.name, true);
      return;
    }
    res.cookie(cookieName, rotated, { ...cookieOptions, maxAge: life });
    if (purpose === 'manage') {
      res.redirect(303, '/account/connections');
      return;
    }
    if (!client || !requested) throw browserError();
    const scopes: ItemScope[] = requested;
    render(
      res,
      `Allow ${client.name} to connect?`,
      `<p>${escape(client.name)} is requesting access to your Lapse items.</p>
      <article><ul>${scopes.map((scope) => `<li>${scopeDescriptions[scope]}</li>`).join('')}</ul><p>You can revoke this connection in Connected applications.</p></article>
      <form method="post" action="/oauth/authorize/decision">${hidden('csrf', this.oauth.csrf(rotated))}
      <div class="actions"><button name="decision" value="allow">${scopes.length === 1 && scopes[0] === 'items:read' ? 'Allow read access' : 'Allow requested access'}</button>
      <button class="quiet" name="decision" value="deny">Deny access</button></div></form>`,
      { callbackOrigin: httpsUrl(client.redirect_uri).origin },
    );
  }

  @Post('oauth/authorize/login')
  authLogin(@Req() req: Request, @Res() res: Response) {
    return this.login(req, res, 'authorize');
  }

  @Post('oauth/authorize/decision')
  async consent(@Req() req: Request, @Res() res: Response) {
    const { cookie, body } = this.verifiedForm(req, res, ['csrf', 'decision']);
    if (!['allow', 'deny'].includes(body.decision)) throw browserError();
    const result = await this.db.transaction(async (tx) => {
      const flow = await this.inspect(tx, cookie, 'authorize', true);
      if (!flow?.user_id || !flow.authorization) throw browserError();
      const target = flow.authorization;
      const client = await this.registered(tx, target, true);
      const requested = itemScopes(target.scope);
      if (!requested || !permits(client.allowed_scope, requested))
        throw browserError();
      const owner = await this.oauth.account(tx, flow.user_id, true);
      if (!owner || owner.token_version !== flow.account_version)
        throw browserError();
      const redirect = new URL(client.redirect_uri);
      redirect.searchParams.set('state', target.state);
      redirect.searchParams.set('iss', this.oauth.settings.issuer);
      if (body.decision === 'allow') {
        const code = secret();
        await tx('lapse_integration_codes').insert({
          digest: hash(code),
          user_id: owner.id,
          client_id: client.id,
          account_version: owner.token_version,
          redirect_uri: client.redirect_uri,
          client_revision: client.revision,
          challenge: target.challenge,
          scope: requested.join(' '),
          resource_version: 2,
          expires_at: new Date(Date.now() + 90_000),
        });
        redirect.searchParams.set('code', code);
        await this.oauth.audit(tx, owner.id, client.id, 'consented');
      } else {
        redirect.searchParams.set('error', 'access_denied');
        await this.oauth.audit(tx, owner.id, client.id, 'denied');
      }
      await tx('lapse_integration_interactions')
        .where({ id: flow.id })
        .delete();
      return redirect.href;
    });
    res.clearCookie(cookieName, cookieOptions);
    // A 303 redirect carries only the code and state in Location, with no body echo.
    res.status(303).set('Location', result).end();
  }

  @Get('account/connections')
  async applications(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    const { cursor } = strings(req.query, ['cursor']);
    if (cursor !== undefined && !uuid.test(cursor)) throw browserError();
    const cookie = safeCookie(req);
    const flow = await this.inspect(this.db, cookie, 'manage');
    const owner = flow?.user_id
      ? await this.oauth.account(this.db, flow.user_id)
      : undefined;
    if (!owner || owner.token_version !== flow?.account_version) {
      const peer = integrationPeer(req, this.oauth.settings);
      await this.oauth.rate(res, 'browser-manage:' + peer, 30);
      this.loginPage(res, 'manage', await this.start(res, 'manage'));
      return;
    }
    const pageSize = 20;
    const query = this.db('lapse_integration_grants as g')
      .join('lapse_integration_clients as c', 'c.id', 'g.client_id')
      .where({
        'g.user_id': owner.id,
        'g.account_version': owner.token_version,
        'c.active': true,
      })
      .whereNull('g.revoked_at')
      .where('g.expires_at', '>', this.db.fn.now())
      .orderBy('g.id', 'desc')
      .limit(pageSize + 1);
    if (cursor) query.where('g.id', '<', cursor);
    const grants = await query.select<ListedGrant[]>(
      'g.id',
      'c.name',
      'g.created_at',
      'g.scope',
      'g.resource_version',
    );
    const rows = grants
      .slice(0, pageSize)
      .map(
        (
          row,
        ) => `<article><h2>${escape(row.name)}</h2><small>${row.resource_version === 1 ? 'Read expirations' : escape(row.scope)} · Connected ${row.created_at.toISOString().slice(0, 10)}</small>
      <form method="post" action="/account/connections/revoke">${hidden('csrf', this.oauth.csrf(cookie))}${hidden('grant', row.id)}
      <button class="quiet" aria-label="Revoke ${escape(row.name)}">Revoke access</button></form></article>`,
      )
      .join('');
    const next = grants.length > pageSize ? grants[pageSize - 1].id : null;
    render(
      res,
      'Connected applications',
      `<p>Review the permissions you granted to applications connected to Lapse.</p>
      ${rows || '<p>No connected applications.</p>'}
      ${next ? `<p><a href="/account/connections?cursor=${escape(next)}">More connected applications</a></p>` : ''}`,
    );
  }

  @Post('account/connections/login')
  manageLogin(@Req() req: Request, @Res() res: Response) {
    return this.login(req, res, 'manage');
  }

  @Post('account/connections/revoke')
  async revoke(@Req() req: Request, @Res() res: Response) {
    const { cookie, body } = this.verifiedForm(req, res, ['csrf', 'grant']);
    if (!uuid.test(body.grant ?? '')) throw browserError();
    await this.db.transaction(async (tx) => {
      const flow = await this.inspect(tx, cookie, 'manage', true);
      if (!flow?.user_id) throw browserError();
      const owner = await this.oauth.account(tx, flow.user_id, true);
      if (!owner || owner.token_version !== flow.account_version)
        throw browserError();
      const grant = await tx('lapse_integration_grants')
        .where({ id: body.grant, user_id: owner.id })
        .first();
      if (grant) await this.oauth.revokeGrant(tx, grant, 'owner_revoked');
    });
    res.redirect(303, '/account/connections');
  }
}
