import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import OAuth2Server from '@node-oauth/oauth2-server';
import type { Response } from 'express';
import type { Knex } from 'knex';
import { DATABASE } from '../database/database.js';
import {
  ACCESS_SECONDS,
  AUDIENCE,
  clientId,
  day,
  hash,
  opaque,
  itemScopes,
  permits,
  uuid,
  type ItemScope,
  type IntegrationConfig,
} from './config.js';

export const INTEGRATION_CONFIG = Symbol('Lapse integration config');
export const secret = () => randomBytes(32).toString('base64url');
export type ClientRow = {
  id: string;
  name: string;
  redirect_uri: string;
  revision: string;
  active: boolean;
  secret_digest: string;
  allowed_scope: string;
};
export type Account = {
  id: string;
  token_version: number;
  timezone: string | null;
};
type Grant = {
  id: string;
  user_id: string;
  client_id: string;
  subject_id: string;
  scope: string;
  resource_version: number;
  account_version: number;
  expires_at: Date;
  revoked_at: Date | null;
};
type CodeRow = {
  digest: string;
  user_id: string;
  client_id: string;
  account_version: number;
  redirect_uri: string;
  challenge: string;
  client_revision: string;
  scope: string;
  resource_version: number;
  expires_at: Date;
  used_at: Date | null;
  issued_grant_id: string | null;
};
type RefreshRow = {
  digest: string;
  family_id: string;
  grant_id: string;
  user_id: string;
  client_id: string;
  scope: string;
  account_version: number;
  expires_at: Date;
  used_at: Date | null;
  family_revoked: Date | null;
  grant_revoked: Date | null;
};
type Claims = {
  sub: string;
  client_id: string;
  grant_id: string;
  family_id: string;
  scope: string;
  iss: string;
  aud: string;
  exp: number;
  iat: number;
  jti: string;
};
export type Identity = {
  subject: string;
  userId: string;
  clientId: string;
  timezone: string | null;
  scopes: ItemScope[];
  resourceVersion: number;
};
type ExchangeUser = { account: Account; code?: CodeRow; refresh?: RefreshRow };
const grants = ['authorization_code', 'refresh_token'];
const wrappedClient = (client: ClientRow): OAuth2Server.Client => ({
  id: client.id,
  grants,
  redirectUris: [client.redirect_uri],
});

export function oauthError(error: string, status = 400) {
  return new HttpException({ error }, status);
}

const equalDigest = (a: string, b: string) => {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return (
    left.length === 32 && right.length === 32 && timingSafeEqual(left, right)
  );
};

@Injectable()
export class IntegrationOAuth {
  private readonly jwt = new JwtService();
  constructor(
    @Inject(DATABASE) private readonly db: Knex,
    @Inject(INTEGRATION_CONFIG)
    private readonly config: IntegrationConfig | null,
  ) {}

  get settings() {
    if (!this.config) throw new NotFoundException();
    return this.config;
  }

  client(db: Knex, id: string, lock = false) {
    const query = db<ClientRow>('lapse_integration_clients').where({
      id,
      active: true,
    });
    if (lock) query.forShare();
    return query.first();
  }

  async authenticateClient(db: Knex, id: string, value?: string) {
    if (!clientId.test(id) || !value || !opaque.test(value)) return;
    const row = await this.client(db, id, true);
    if (!row || !equalDigest(row.secret_digest, hash(value))) return;
    return row;
  }

  account(db: Knex, id: string, lock = false) {
    const query = db<Account>('master_users')
      .where('id', id)
      .where('is_active', true);
    if (lock) query.forUpdate();
    return query.first('id', 'token_version', 'timezone');
  }

  async rate(response: Response, bucket: string, limit: number, seconds = 60) {
    const answer = await this.db.raw<{
      rows: { hits: number; retry_after: number }[];
    }>(
      `
      insert into lapse_integration_rate_limits(bucket,hits,expires_at)
      values (?,1,now()+?*interval '1 second')
      on conflict(bucket) do update set hits=case when lapse_integration_rate_limits.expires_at<=now() then 1
      else least(lapse_integration_rate_limits.hits+1,10000) end,
      expires_at=case when lapse_integration_rate_limits.expires_at<=now() then excluded.expires_at
      else lapse_integration_rate_limits.expires_at end
      returning hits, greatest(1, ceil(extract(epoch from expires_at - now())))::integer as retry_after
    `,
      [hash(bucket), seconds],
    );
    const { hits, retry_after } = answer.rows[0];
    if (hits > limit) {
      response.set('Retry-After', String(retry_after));
      throw oauthError('slow_down', 429);
    }
  }

  audit(
    db: Knex,
    user: string,
    client: string,
    event: string,
    itemId?: string,
  ) {
    return db('lapse_integration_audit').insert({
      user_id: user,
      client_id: client,
      event,
      ...(itemId ? { item_id: itemId } : {}),
    });
  }

  async revokeGrant(db: Knex, grant: Grant, reason: string) {
    const now = new Date();
    if (
      !(await db('lapse_integration_grants')
        .where({ id: grant.id })
        .whereNull('revoked_at')
        .update({ revoked_at: now }))
    )
      return;
    await db('lapse_integration_families')
      .where({ grant_id: grant.id })
      .whereNull('revoked_at')
      .update({ revoked_at: now });
    await this.audit(db, grant.user_id, grant.client_id, reason);
  }

  private async refreshRow(db: Knex, digest: string) {
    return db('lapse_integration_refresh as r')
      .join('lapse_integration_families as f', 'f.id', 'r.family_id')
      .join('lapse_integration_grants as g', 'g.id', 'f.grant_id')
      .where('r.digest', digest)
      .first<RefreshRow>(
        'r.digest',
        'r.used_at',
        'r.family_id',
        'f.grant_id',
        'f.expires_at',
        'g.user_id',
        'g.client_id',
        'g.account_version',
        db.raw('coalesce(r.scope, g.scope) as scope'),
        { family_revoked: 'f.revoked_at', grant_revoked: 'g.revoked_at' },
      );
  }

  private async grantById(db: Knex, id: string) {
    return db<Grant>('lapse_integration_grants').where({ id }).first();
  }

  private async authorizeCode(db: Knex, client: ClientRow, code: string) {
    if (!opaque.test(code)) return;
    const digest = hash(code);
    const prior = await db<CodeRow>('lapse_integration_codes')
      .where({ digest, client_id: client.id })
      .first();
    if (!prior) return;
    const account = await this.account(db, prior.user_id, true);
    const row = await db<CodeRow>('lapse_integration_codes')
      .where({ digest, client_id: client.id })
      .forUpdate()
      .first();
    const scopes = itemScopes(row?.scope);
    if (
      !account ||
      !row ||
      row.account_version !== account.token_version ||
      row.redirect_uri !== client.redirect_uri ||
      row.client_revision !== client.revision ||
      !scopes ||
      !permits(client.allowed_scope, scopes)
    )
      return;
    if (row.used_at) {
      if (row.issued_grant_id && +row.expires_at > Date.now()) {
        const grant = await this.grantById(db, row.issued_grant_id);
        if (grant) await this.revokeGrant(db, grant, 'code_reuse');
      }
      return;
    }
    return {
      user: { account, code: row } satisfies ExchangeUser,
      client: wrappedClient(client),
      authorizationCode: code,
      codeChallenge: row.challenge,
      codeChallengeMethod: 'S256',
      expiresAt: row.expires_at,
      redirectUri: row.redirect_uri,
      scope: scopes,
    };
  }

  private async authorizeRefresh(db: Knex, client: ClientRow, token: string) {
    if (!opaque.test(token)) return;
    const digest = hash(token);
    const prior = await this.refreshRow(db, digest);
    if (!prior || prior.client_id !== client.id) return;
    const account = await this.account(db, prior.user_id, true);
    const row = await this.refreshRow(db, digest);
    const scopes = itemScopes(row?.scope);
    if (
      !account ||
      !row ||
      row.grant_revoked ||
      row.family_revoked ||
      row.account_version !== account.token_version ||
      !scopes ||
      !permits(client.allowed_scope, scopes) ||
      +row.expires_at <= Date.now()
    )
      return;
    const grant = await this.grantById(db, row.grant_id);
    if (
      !grant ||
      !permits(grant.scope, scopes) ||
      +grant.expires_at <= Date.now() ||
      grant.revoked_at
    )
      return;
    if (row.used_at) {
      await this.revokeGrant(db, grant, 'refresh_reuse');
      return;
    }
    return {
      user: { account, refresh: row } satisfies ExchangeUser,
      client: wrappedClient(client),
      refreshToken: token,
      refreshTokenExpiresAt: row.expires_at,
      scope: scopes,
    };
  }

  private async rotate(
    db: Knex,
    token: Omit<OAuth2Server.Token, 'client' | 'user'>,
    client: OAuth2Server.Client,
    auth: ExchangeUser,
  ) {
    const { account, code, refresh } = auth;
    const scopes = itemScopes(token.scope?.join(' '));
    if (!scopes) throw new Error('Invalid granted OAuth scopes');
    const scope = scopes.join(' ');
    let grant: Grant;
    let family: { id: string; expires_at: Date };
    if (code) {
      const prior = await db<Grant>('lapse_integration_grants')
        .where({ user_id: account.id, client_id: client.id })
        .whereNull('revoked_at')
        .first();
      if (prior) await this.revokeGrant(db, prior, 'relinked');
      const subjectQuery = { user_id: account.id, client_id: client.id };
      await db('lapse_integration_subjects')
        .insert(subjectQuery)
        .onConflict(['user_id', 'client_id'])
        .ignore();
      const subject = await db('lapse_integration_subjects')
        .where(subjectQuery)
        .first<{ id: string }>('id');
      if (!subject) throw new Error('Missing integration subject');
      const expiry = new Date(Date.now() + 30 * day);
      [grant] = await db<Grant>('lapse_integration_grants')
        .insert({
          ...subjectQuery,
          subject_id: subject.id,
          account_version: account.token_version,
          scope,
          resource_version: code.resource_version,
          expires_at: expiry,
        })
        .returning('*');
      [family] = await db('lapse_integration_families')
        .insert({ grant_id: grant.id, expires_at: expiry })
        .returning(['id', 'expires_at']);
      await db('lapse_integration_codes')
        .where({ digest: code.digest })
        .update({ issued_grant_id: grant.id });
      await this.audit(db, account.id, client.id, 'linked');
    } else if (refresh) {
      const current = await this.grantById(db, refresh.grant_id);
      if (!current) throw new Error('Missing integration grant');
      grant = current;
      family = { id: refresh.family_id, expires_at: refresh.expires_at };
      await this.audit(db, account.id, client.id, 'rotated');
    } else throw new Error('Missing OAuth grant context');

    const refreshToken: unknown = token.refreshToken;
    if (typeof refreshToken !== 'string' || !opaque.test(refreshToken))
      throw new Error('Invalid generated refresh token');
    await db('lapse_integration_refresh').insert({
      digest: hash(refreshToken),
      family_id: family.id,
      scope,
    });
    const { issuer, kid, signingKey } = this.settings;
    const accessToken = await this.jwt.signAsync(
      {
        client_id: client.id,
        grant_id: grant.id,
        family_id: family.id,
        scope,
      },
      {
        issuer,
        audience: AUDIENCE,
        subject: grant.subject_id,
        jwtid: randomUUID(),
        expiresIn: ACCESS_SECONDS,
        algorithm: 'RS256',
        header: { alg: 'RS256', typ: 'at+jwt', kid },
        privateKey: signingKey.export({ format: 'pem', type: 'pkcs8' }),
      },
    );
    return {
      ...token,
      accessToken,
      refreshToken,
      refreshTokenExpiresAt: family.expires_at,
      scope: scopes,
      client,
      user: { id: grant.subject_id },
    };
  }

  async exchange(
    headers: OAuth2Server.Request['headers'],
    body: Record<string, string>,
  ) {
    return this.db.transaction(async (tx) => {
      let accepted: ClientRow | undefined;
      const model: OAuth2Server.AuthorizationCodeModel &
        OAuth2Server.RefreshTokenModel = {
        getClient: async (id, value) => {
          accepted = await this.authenticateClient(tx, id, value);
          return accepted ? wrappedClient(accepted) : false;
        },
        getAuthorizationCode: async (code) =>
          accepted ? this.authorizeCode(tx, accepted, code) : undefined,
        revokeAuthorizationCode: async (code) =>
          !!(await tx('lapse_integration_codes')
            .where({ digest: hash(code.authorizationCode) })
            .whereNull('used_at')
            .update({ used_at: new Date() })),
        getRefreshToken: async (token) =>
          accepted ? this.authorizeRefresh(tx, accepted, token) : undefined,
        revokeToken: async (token) =>
          !!(await tx('lapse_integration_refresh')
            .where({ digest: hash(token.refreshToken) })
            .whereNull('used_at')
            .update({ used_at: new Date() })),
        generateRefreshToken: () => Promise.resolve(secret()),
        validateScope: (_user, _client, requested) => {
          const scopes = itemScopes(requested?.join(' '));
          return Promise.resolve(
            scopes && accepted && permits(accepted.allowed_scope, scopes)
              ? scopes
              : false,
          );
        },
        saveToken: async (token, client, user) =>
          this.rotate(tx, token, client, user as ExchangeUser),
        getAccessToken: () => Promise.resolve(false),
        saveAuthorizationCode: () => Promise.resolve(false),
      };
      const server = new OAuth2Server({
        model,
        requirePKCE: true,
        alwaysIssueNewRefreshToken: true,
        accessTokenLifetime: ACCESS_SECONDS,
        refreshTokenLifetime: 30 * 86400,
      });
      try {
        const result = await server.token(
          new OAuth2Server.Request({
            headers: headers ?? {},
            method: 'POST',
            body,
            query: {},
          }),
          new OAuth2Server.Response(),
        );
        return {
          access_token: result.accessToken,
          refresh_token: result.refreshToken,
          token_type: 'Bearer',
          expires_in: ACCESS_SECONDS,
          scope: result.scope?.join(' '),
        };
      } catch (error) {
        // Commit deliberate replay revocation and PKCE consumption. Roll back storage/signing errors.
        if (!(error instanceof OAuth2Server.OAuthError) || error.code >= 500)
          throw error;
        const allowed = [
          'invalid_client',
          'invalid_grant',
          'invalid_scope',
          'unsupported_grant_type',
          'unauthorized_client',
        ];
        return {
          error: allowed.includes(error.name) ? error.name : 'invalid_request',
        };
      }
    });
  }

  private async verified(token: string): Promise<Claims | null> {
    if (
      token.length > 4096 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(token)
    )
      return null;
    try {
      const { issuer, kid, publicKey } = this.settings;
      const payload = await this.jwt.verifyAsync<Claims>(token, {
        issuer,
        audience: AUDIENCE,
        algorithms: ['RS256'],
        publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
      });
      const header = this.jwt.decode<{
        header?: { typ?: string; kid?: string };
      }>(token, { complete: true })?.header;
      if (
        header?.typ !== 'at+jwt' ||
        header.kid !== kid ||
        payload.aud !== AUDIENCE ||
        payload.iss !== issuer ||
        ![payload.sub, payload.grant_id, payload.family_id, payload.jti].every(
          (value) => typeof value === 'string' && uuid.test(value),
        ) ||
        typeof payload.client_id !== 'string' ||
        !clientId.test(payload.client_id) ||
        !itemScopes(payload.scope) ||
        !Number.isInteger(payload.iat) ||
        !Number.isInteger(payload.exp) ||
        payload.exp - payload.iat > ACCESS_SECONDS ||
        payload.iat > Math.floor(Date.now() / 1000) ||
        payload.exp <= payload.iat
      )
        return null;
      return payload;
    } catch {
      return null;
    }
  }

  async identity(
    token: string,
    db = this.db,
    lock = false,
  ): Promise<Identity | null> {
    const claims = await this.verified(token);
    if (!claims) return null;
    if (lock) {
      if (!(await this.client(db, claims.client_id, true))) return null;
      const grant = await this.grantById(db, claims.grant_id);
      if (!grant || !(await this.account(db, grant.user_id, true))) return null;
    }
    const data = await db('lapse_integration_grants as g')
      .join('lapse_integration_families as f', 'f.grant_id', 'g.id')
      .join('lapse_integration_clients as c', 'c.id', 'g.client_id')
      .join('master_users as u', 'u.id', 'g.user_id')
      .where({
        'g.id': claims.grant_id,
        'g.subject_id': claims.sub,
        'g.client_id': claims.client_id,
        'f.id': claims.family_id,
        'c.active': true,
        'u.is_active': true,
      })
      .whereRaw('g.account_version = u.token_version')
      .whereNull('g.revoked_at')
      .whereNull('f.revoked_at')
      .where('g.expires_at', '>', db.fn.now())
      .where('f.expires_at', '>', db.fn.now())
      .first<{
        user_id: string;
        timezone: string | null;
        scope: string;
        allowed_scope: string;
        resource_version: number;
      }>(
        'g.user_id',
        'u.timezone',
        'g.scope',
        'c.allowed_scope',
        'g.resource_version',
      );
    const scopes = itemScopes(claims.scope)!;
    return data &&
      claims.exp > Date.now() / 1000 &&
      permits(data.scope, scopes) &&
      permits(data.allowed_scope, scopes)
      ? {
          userId: data.user_id,
          subject: claims.sub,
          clientId: claims.client_id,
          timezone: data.timezone,
          scopes,
          resourceVersion: data.resource_version,
        }
      : null;
  }

  async revokeToken(id: string, value: string, token: string) {
    return this.db.transaction(async (tx) => {
      const client = await this.authenticateClient(tx, id, value);
      if (!client) return false;
      const refresh = opaque.test(token)
        ? await this.refreshRow(tx, hash(token))
        : undefined;
      const access = refresh ? null : await this.verified(token);
      const grantId =
        refresh?.client_id === id
          ? refresh.grant_id
          : access?.client_id === id
            ? access.grant_id
            : null;
      if (!grantId) return true;
      const grant = await this.grantById(tx, grantId);
      if (grant?.client_id === id) {
        // Serialize with refresh and relink without involving Lapse account sessions.
        await this.account(tx, grant.user_id, true);
        await this.revokeGrant(tx, grant, 'client_revoked');
      }
      return true;
    });
  }

  jwks() {
    const { publicKey, kid } = this.settings;
    return {
      keys: [
        {
          ...publicKey.export({ format: 'jwk' }),
          kid,
          alg: 'RS256',
          use: 'sig',
        },
      ],
    };
  }

  csrf(cookie: string) {
    return createHash('sha256')
      .update('lapse-browser-consent:' + cookie)
      .digest('hex');
  }
}
