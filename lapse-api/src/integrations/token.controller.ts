import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AUDIENCE,
  httpsRequest,
  integrationPeer,
  opaque,
  privateHeaders,
  itemScopes,
  SCOPES,
} from './config.js';
import { basic, form } from './http.js';
import { IntegrationOAuth, oauthError } from './oauth.service.js';

@Controller()
export class IntegrationTokenController {
  constructor(private readonly oauth: IntegrationOAuth) {}

  private secure(req: Request, res: Response) {
    privateHeaders(res);
    if (!httpsRequest(req, this.oauth.settings))
      throw oauthError('invalid_request');
  }

  private invalidClient(res: Response): never {
    res.set('WWW-Authenticate', 'Basic realm="Lapse integrations"');
    throw oauthError('invalid_client', 401);
  }

  @Post('oauth/token')
  async token(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate(res, 'token:' + peer, 120);
    const client = basic(req);
    if (!client) this.invalidClient(res);
    await this.oauth.rate(res, 'token:' + peer + ':' + client.id, 60);
    const body = form(req, [
      'grant_type',
      'code',
      'code_verifier',
      'redirect_uri',
      'refresh_token',
      'scope',
      'resource',
    ]);
    if (body.resource !== undefined && body.resource !== AUDIENCE)
      throw oauthError('invalid_target');
    if (body.grant_type === 'authorization_code') {
      if (
        !opaque.test(body.code ?? '') ||
        !/^[\w.~-]{43,128}$/u.test(body.code_verifier ?? '') ||
        !body.redirect_uri ||
        body.redirect_uri.length > 512 ||
        body.refresh_token !== undefined ||
        body.scope !== undefined
      ) {
        throw oauthError('invalid_request');
      }
    } else if (body.grant_type === 'refresh_token') {
      if (
        !opaque.test(body.refresh_token ?? '') ||
        [body.code, body.code_verifier, body.redirect_uri].some(
          (value) => value !== undefined,
        )
      ) {
        throw oauthError('invalid_request');
      }
      if (body.scope !== undefined && !itemScopes(body.scope))
        throw oauthError('invalid_scope');
    } else
      throw oauthError(
        body.grant_type ? 'unsupported_grant_type' : 'invalid_request',
      );
    const result = await this.oauth.exchange(req.headers, body);
    if (result.error) {
      if (result.error === 'invalid_client') this.invalidClient(res);
      throw oauthError(result.error);
    }
    res.status(200).json(result);
  }

  @Post('oauth/revoke')
  async revoke(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    const peer = integrationPeer(req, this.oauth.settings);
    await this.oauth.rate(res, 'token-revoke:' + peer, 60);
    const client = basic(req);
    if (!client) this.invalidClient(res);
    const body = form(req, ['token', 'token_type_hint']);
    if (!body.token || body.token.length > 4096)
      throw oauthError('invalid_request');
    if (!(await this.oauth.revokeToken(client.id, client.value, body.token)))
      this.invalidClient(res);
    res.status(200).end();
  }

  @Get('.well-known/oauth-authorization-server')
  metadata(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    const { issuer } = this.oauth.settings;
    res.json({
      issuer,
      authorization_endpoint: issuer + '/oauth/authorize',
      token_endpoint: issuer + '/oauth/token',
      revocation_endpoint: issuer + '/oauth/revoke',
      jwks_uri: issuer + '/.well-known/jwks.json',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: SCOPES,
      token_endpoint_auth_methods_supported: ['client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['client_secret_basic'],
      authorization_response_iss_parameter_supported: true,
    });
  }

  @Get('.well-known/jwks.json')
  keys(@Req() req: Request, @Res() res: Response) {
    this.secure(req, res);
    res.json(this.oauth.jwks());
  }
}
