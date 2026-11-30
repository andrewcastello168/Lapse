import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
} from 'node:crypto';
import type { Request, Response } from 'express';
import { isIP } from 'node:net';

export const AUDIENCE = 'urn:lapse:integrations:v1';
export const SCOPES = [
  'items:read',
  'items:create',
  'items:update',
  'items:delete',
] as const;
export type ItemScope = (typeof SCOPES)[number];
export function itemScopes(value: unknown): ItemScope[] | null {
  if (typeof value !== 'string' || value.length > 128) return null;
  const parts = value.split(' ');
  const normalized = SCOPES.filter((scope) => parts.includes(scope));
  return normalized.length === parts.length ? normalized : null;
}
export function permits(allowed: string, requested: ItemScope[]) {
  const available = itemScopes(allowed);
  return !!available && requested.every((scope) => available.includes(scope));
}
export const ACCESS_SECONDS = 600;
export const day = 86_400_000;
export const opaque = /^[A-Za-z0-9_-]{43}$/;
export const clientId = /^[a-zA-Z0-9._-]{3,80}$/;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

export function httpsUrl(value: string) {
  if (
    value.length > 512 ||
    !value.startsWith('https://') ||
    value.includes('\\') ||
    /[\p{Cc}\p{White_Space}]/u.test(value)
  )
    throw new Error('Use an exact HTTPS URL');
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    value.includes('#') ||
    url.href !== value
  )
    throw new Error('Use a canonical HTTPS URL');
  return url;
}

export type IntegrationConfig = {
  issuer: string;
  signingKey: KeyObject;
  publicKey: KeyObject;
  kid: string;
  proxy: string | null;
  vercel: boolean;
};

export function integrationConfig(
  env: NodeJS.ProcessEnv = process.env,
): IntegrationConfig | null {
  if (!env.LAPSE_INTEGRATION_ISSUER && !env.LAPSE_INTEGRATION_PRIVATE_KEY)
    return null;
  try {
    const vercel =
      env.VERCEL === '1' &&
      (env.VERCEL_ENV === 'production' || env.VERCEL_ENV === 'preview');
    let issuer = env.LAPSE_INTEGRATION_ISSUER ?? '';
    if (!issuer && vercel) {
      const host =
        env.VERCEL_ENV === 'production'
          ? env.VERCEL_PROJECT_PRODUCTION_URL
          : env.VERCEL_BRANCH_URL || env.VERCEL_URL;
      if (host) issuer = 'https://' + host;
    }
    const url = httpsUrl(issuer + '/');
    if (url.origin !== issuer) throw new Error();
    const proxy = env.LAPSE_INTEGRATION_TLS_PROXY?.trim() || null;
    if (proxy && !isIP(proxy)) throw new Error();
    const signingKey = createPrivateKey(
      Buffer.from(env.LAPSE_INTEGRATION_PRIVATE_KEY ?? '', 'base64').toString(
        'utf8',
      ),
    );
    if (
      signingKey.asymmetricKeyType !== 'rsa' ||
      (signingKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    )
      throw new Error();
    const publicKey = createPublicKey(signingKey);
    const kid = hash(
      publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    ).slice(0, 32);
    return { issuer, signingKey, publicKey, kid, proxy, vercel };
  } catch {
    throw new Error(
      'Invalid Lapse integration HTTPS issuer, RSA private key, or trusted TLS proxy configuration',
    );
  }
}

export function httpsRequest(req: Request, settings: IntegrationConfig) {
  // Hosted Vercel Functions receive requests through its HTTPS ingress. Restrict
  // OAuth to the configured issuer even if the deployment has other aliases.
  if (settings.vercel)
    return (
      req.headers.host?.toLowerCase() === new URL(settings.issuer).host &&
      req.headers['x-forwarded-proto'] === 'https'
    );
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  return (
    req.secure ||
    (!!settings.proxy &&
      peer === settings.proxy &&
      req.headers['x-forwarded-proto'] === 'https')
  );
}

export function integrationPeer(req: Request, settings: IntegrationConfig) {
  const forwarded = req.headers['x-vercel-forwarded-for'];
  if (settings.vercel && typeof forwarded === 'string' && isIP(forwarded))
    return forwarded;
  return req.ip;
}

export function privateHeaders(res: Response) {
  res.set({
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
}
