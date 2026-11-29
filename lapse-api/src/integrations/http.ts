import { urlencoded } from 'express';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { clientId, opaque, privateHeaders } from './config.js';
import { oauthError } from './oauth.service.js';

export const privateRoutes = [
  '/oauth',
  '/account/connections',
  '/integrations/v1',
];

// Register before Nest initializes its general-purpose body parsers.
export function limitIntegrationRequests(app: INestApplication) {
  const parse = urlencoded({
    extended: false,
    limit: '4kb',
    parameterLimit: 12,
    inflate: false,
  });
  app.use(privateRoutes, (req: Request, res: Response, next: NextFunction) => {
    privateHeaders(res);
    if (req.originalUrl.length > 2048) {
      res.status(414).json({ error: 'invalid_request' });
      return;
    }
    if (req.method !== 'POST') {
      next();
      return;
    }
    if (!req.is('application/x-www-form-urlencoded')) {
      res.status(415).json({ error: 'invalid_request' });
      return;
    }
    parse(req, res, (error?: { status?: number }) => {
      if (error) {
        res
          .status(error.status === 413 ? 413 : 400)
          .json({ error: 'invalid_request' });
        return;
      }
      next();
    });
  });
}

export function strings(input: unknown, allowed: string[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw oauthError('invalid_request');
  const rows = Object.entries(input);
  if (
    rows.some(
      ([key, value]) =>
        !allowed.includes(key) ||
        typeof value !== 'string' ||
        value.length > 4096,
    )
  ) {
    throw oauthError('invalid_request');
  }
  return Object.fromEntries(rows) as Record<string, string>;
}

export function form(req: Request, allowed: string[]) {
  if (!req.is('application/x-www-form-urlencoded'))
    throw oauthError('invalid_request', 415);
  return strings(req.body, allowed);
}

export function basic(req: Request) {
  const header = req.get('authorization') ?? '';
  const encoded = /^Basic ([A-Za-z0-9+/=]{1,180})$/iu.exec(header)?.[1];
  if (!encoded) return null;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const [id, value, extra] = decoded.split(':');
  return extra === undefined && clientId.test(id) && opaque.test(value ?? '')
    ? { id, value }
    : null;
}
