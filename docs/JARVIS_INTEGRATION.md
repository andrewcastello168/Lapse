# Lapse delegated integration v1

Phase 6B.1 gives an approved, confidential server-side client read-only access to expiration records for consenting Lapse accounts. Lapse owns authentication, consent, expiration and reminder delivery. There is no JARVIS database access. The JARVIS Phase 6A adapter remains in mock mode until a later JARVIS change implements and verifies live linking. See the [JARVIS integration contract](https://github.com/andrewcastello168/jarvis/blob/main/docs/LAPSE_INTEGRATION.md).

## Android compatibility

This implementation starts from Lapse `main` at `153f08a67a2a7722b1bff0a05b9c4dd2c3f5ad88`, which includes Events, the revised reminder pipeline and Android navigation fixes. Its Android app uses the regular authenticated `/v2/user-items`, `/v2/catalog`, `/v2/timeline` and `/v2/reminders` routes. The delegated API adds separate read-only routes with `items:read`. An ordinary account still sees its own Events. JARVIS can read only the account's expiration items and active expiration categories and templates, including when an Event ID is explicitly supplied. Notes, reminder messages, locations and meeting URLs are outside the integration scope.

## Enablement and approved clients

The integration is disabled when both integration issuer and key are unset. Enabling it requires a signing key and a canonical HTTPS issuer. Hosted Vercel supplies the issuer domain automatically. Apply migrations with the existing Lapse migration runner before enabling routes.

| Variable | Purpose |
| --- | --- |
| `LAPSE_INTEGRATION_ISSUER` | Optional override on hosted Vercel and required elsewhere when the integration is enabled. Use the exact public HTTPS origin, without a path or trailing slash. |
| `LAPSE_INTEGRATION_PRIVATE_KEY` | Base64-encoded PEM RSA private key of at least 2,048 bits. Provision independently of ordinary `JWT_SECRET`. Only Lapse holds it. |
| `LAPSE_INTEGRATION_TLS_PROXY` | Optional IP for a self-hosted immediate proxy. That peer must terminate TLS, overwrite `X-Forwarded-Proto` and restrict direct backend access. Leave empty for hosted Vercel or direct Nest TLS. |
| `LAPSE_INTEGRATION_CLIENT_ID` | Operator command only. Stable approved client identifier, 3–80 characters from letters, digits, dot, underscore or hyphen. |
| `LAPSE_INTEGRATION_CLIENT_NAME` | Operator command only. Human-readable display name used on consent and revocation pages. |
| `LAPSE_INTEGRATION_CLIENT_SECRET` | Operator command only. Independent 32 random bytes encoded as 43 base64url characters without padding. Deliver to the JARVIS server via secret management. |
| `LAPSE_INTEGRATION_REDIRECT_URI` | Operator command only. Exact canonical HTTPS callback for the client. No credentials, fragment or OAuth response query parameter names. One callback per client ID. |

The following command produces the expected private key encoding. Capture the result through the deployment's secret manager.

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl base64 -A
```

From `lapse-api`, run `pnpm build` and then `node --env-file=.env scripts/integration-admin.mjs register`. Registration is explicit and has no public API. Reapplying identical values is idempotent. Changing a registered client's configuration rotates its revision, invalidates outstanding consent/codes and revokes active grants. With the client ID set, `node --env-file=.env scripts/integration-admin.mjs disable` deactivates the client and revokes its grants. A re-enabled client must link again.

Use the existing server database access boundary. Keep integration tables inaccessible from the Supabase Data API and do not create a JARVIS database account. At the TLS edge, suppress integration authorization headers, cookies, query strings, request bodies and response `Location` from logs. Set ingress header and request limits and TLS before exposing the routes. Network limits use Vercel's client IP header on hosted Vercel and the immediate network peer elsewhere, with tighter account/client limits where applicable. If several callers share a proxy, monitor the shared peer limit.

## Deploy the Lapse API to Vercel

1. In the Vercel project for the API, use `lapse-api` as the Root Directory and select Node.js 22.x or 24.x. Vercel detects NestJS from `src/main.ts` and serves the existing paths directly, including the OAuth and discovery routes. Use the existing Lapse API environment settings for the deployment. [NestJS on Vercel](https://vercel.com/docs/frameworks/backend/nestjs)
2. Enable access to **System Environment Variables** in Vercel. Add `LAPSE_INTEGRATION_PRIVATE_KEY` as a sensitive server-side variable for the environment. Leave `LAPSE_INTEGRATION_TLS_PROXY` empty. In production, Lapse uses the HTTPS domain in `VERCEL_PROJECT_PRODUCTION_URL`. In Preview, it uses `VERCEL_BRANCH_URL` with `VERCEL_URL` as a fallback. Choose that HTTPS origin as the Lapse URL in JARVIS. If you prefer another domain assigned to the same deployment, set `LAPSE_INTEGRATION_ISSUER` to that origin. Lapse only serves OAuth requests on the selected host over HTTPS. [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables) · [Vercel request headers](https://vercel.com/docs/headers/request-headers)
3. Use the existing Lapse migration procedure to apply `202611300001_jarvis_integration_v1.cjs` before enabling consent, token exchange, or resource access in that database. Migrations run separately from the Vercel build and request handler.
4. Redeploy after changing the environment variables. The public discovery check is `GET /.well-known/oauth-authorization-server` on the issuer domain. It should return HTTP 200 with the configured issuer. `GET /.well-known/jwks.json` should return the public RSA key. For browser and server-to-server access, those routes and the OAuth/resource routes must be reachable on the chosen domain without an additional Vercel sign-in prompt.
5. Register the JARVIS confidential client using the operator command once JARVIS has an exact HTTPS callback. The client ID, name, secret and redirect URI are operator inputs. Discovery does not require client registration.

For a Preview or an isolated smoke test, use the Preview API domain and a separate database and signing key.

## OAuth authorization

1. JARVIS starts inside an authenticated JARVIS server session. Generate a random one-use state and PKCE verifier and retain them server-side for at most five minutes. Bind both to the JARVIS owner, client, issuer and callback. The verifier is 43–128 RFC 7636 unreserved characters. Compute the challenge as unpadded base64url SHA-256 of the verifier.
2. Redirect the browser to `GET /oauth/authorize` with these parameters. Lapse checks the callback byte-for-byte against the registered value before any redirect. Authorization and connected applications pages require HTTPS and have no third-party content or scripts.

   ```text
   response_type=code
   client_id=jarvis-integration
   redirect_uri=https://jarvis.example.test/oauth/lapse/callback
   scope=items:read
   state=<22–256 base64url characters>
   code_challenge=<43 base64url characters>
   code_challenge_method=S256
   resource=urn:lapse:integrations:v1
   ```

   `resource` is optional. If supplied, its only accepted value is the audience above. Lapse authenticates the user on Lapse using its existing password verification. The browser interaction cookie is a short-lived, one-purpose `__Host-` cookie with Secure, HttpOnly and SameSite=Strict. Lapse rotates it after sign-in. Form actions check both Origin and a cookie-bound CSRF token. Consent lists the exact read scope and requires an explicit decision. The browser flow does not issue an ordinary Lapse session or expose credentials to JARVIS.
3. Lapse returns a 303 to the registered callback with `code`, `state` and `iss`. A denial returns `error=access_denied`, `state` and `iss`. Invalid client/callback requests stay on Lapse. The code is opaque, expires after 90 seconds and is single-use. JARVIS checks `iss` and atomically consumes state before exchanging the code.
4. Exchange over HTTPS using `POST /oauth/token`, `application/x-www-form-urlencoded` and `Authorization: Basic <base64(client_id:client_secret)>`. These client identifier and secret alphabets are URL-safe. Client credentials in the request body are unsupported.

   ```bash
   curl -u "$SYNTHETIC_CLIENT_ID:$SYNTHETIC_CLIENT_SECRET" \
     --data-urlencode grant_type=authorization_code \
     --data-urlencode "code=$SYNTHETIC_CODE" \
     --data-urlencode "code_verifier=$SYNTHETIC_PKCE_VERIFIER" \
     --data-urlencode redirect_uri=https://jarvis.example.test/oauth/lapse/callback \
     https://lapse.example.test/oauth/token
   ```

   ```json
   {
     "access_token": "<signed bearer JWT>",
     "refresh_token": "<opaque 43-character base64url token>",
     "token_type": "Bearer",
     "expires_in": 600,
     "scope": "items:read"
   }
   ```

   Verify the RS256 signature using `GET /.well-known/jwks.json` and the issuer metadata at `GET /.well-known/oauth-authorization-server`. Verify `typ=at+jwt`, configured `iss`, exact `aud=urn:lapse:integrations:v1`, `client_id`, `scope`, `sub`, `iat` and `exp`. Tokens include opaque `grant_id`, `family_id` and `jti`. Use the verified identity endpoint to bind the connection by `(issuer, subject)`. A subject is stable across relinking for the same Lapse account and approved client. It is distinct across clients and exposes neither account email nor the ordinary Lapse account ID. Account changes require explicit unlinking or selection in JARVIS.
5. To renew, send `grant_type=refresh_token` and `refresh_token` to the same endpoint with Basic client authentication. Optional `scope` may only be `items:read`. Exchange the current token once and replace it atomically with the returned token. The grant and family have a 30-day absolute lifetime. Concurrent or reused refresh requests revoke the grant and family, including the successor. Serialize refreshes in JARVIS. If the response is lost after dispatch, require relinking instead of automatically replaying. Reusing an exchanged code during its lifetime also revokes the issued grant. Bad PKCE or a mismatched callback consumes an unredeemed code. Expected token errors return `{"error":"invalid_grant"}`, `invalid_scope`, `invalid_request` or `unsupported_grant_type` with HTTP 400 as applicable. Failed client authentication is HTTP 401 with a Basic challenge. Oversize paths/bodies, unsupported body types and rate limits use HTTP 414, 413, 415 and 429 respectively.

Keep both token types server-side in JARVIS. Do not put them in browser storage, mobile clients, links, logs or analytics. Use an encrypted credential or vault reference. The client should allowlist the fixed HTTPS issuer, validate bounded response schemas, disable redirects, and drop the saved credential on disconnect. For v1, Lapse serves one active signing key. Replacing it invalidates existing access tokens, which can be refreshed with still-valid delegated refresh tokens.

## Connected applications and revocation

Lapse users can sign in at `GET /account/connections` and revoke a listed connection in the Lapse-owned browser interface. A client can call `POST /oauth/revoke` with Basic authentication and a form body containing `token` (access or refresh, with optional `token_type_hint`). It returns an empty HTTP 200 for successful, unknown or already revoked tokens and never revokes a grant held by another client.

Subsequent resource authorization checks observe revocation, including for an access token that has yet to expire. Every resource request checks current scope, client status, account status and token version, grant and family state and expiry, and signed identity. Suspending an account or changing the ordinary token version invalidates its delegated grants. Revoking an integration alone leaves ordinary Lapse sessions active. Delegated tokens cannot call ordinary Lapse account endpoints, and ordinary tokens cannot call delegated endpoints.

## Read-only resource API

Every request uses `Authorization: Bearer <delegated access_token>` and requires `items:read`. Unauthorized requests return HTTP 401 with `{"error":"invalid_token"}`. Missing or other-owned item IDs return the same HTTP 404. Invalid or duplicate parameters return HTTP 400. Results carry `Cache-Control: no-store`.

| Request | Accepted query | Response |
| --- | --- | --- |
| `GET /integrations/v1/identity` | None | `{ subject: string, issuer: string }` |
| `GET /integrations/v1/items` | `limit`, `cursor`, paired `from` and `to`, `timezone`, `categoryId` | `{ items: Item[], nextCursor: string \| null }` |
| `GET /integrations/v1/items/:id` | `timezone`; path ID is a UUID | `Item` |
| `GET /integrations/v1/categories` | `limit`, `cursor` | `{ items: { id: number, name: string }[], nextCursor: string \| null }` |
| `GET /integrations/v1/master-items` | `limit`, `cursor`, `categoryId` | `{ items: { id: number, name: string, categoryId: number }[], nextCursor: string \| null }` |

Catalogs list active expiration categories and expiration templates. Templates also require an active master item, category and category-to-kind mapping. IDs in the catalogs are positive integers. Catalog pages are ascending by ID, and item pages are ascending by UUID. Treat `nextCursor` as opaque, preserve filters between pages and stop when it is null. `limit` defaults to 20 and accepts 1–20, inclusive. Filtered item pages may contain fewer rows or be empty while a cursor is present because each request scans a bounded 200 candidates. The delegated subject determines item ownership on the server. The resource API uses the existing expiration schedule logic and reads the current item and schedule revisions for its opaque version.

Item projections have these exact fields. Dates are `YYYY-MM-DD`, without time of day.

```json
{
  "id": "c526cd20-3139-4178-8845-0433d78ddb5f",
  "name": "Synthetic domain renewal",
  "categoryId": 2,
  "category": "Subscriptions",
  "expiryType": "RECURRING",
  "effectiveExpiryDate": "2032-02-29",
  "renewalMode": "AUTOMATIC",
  "canRenew": false,
  "version": "07a6e1265011fe119592f74c84282748294e47d38e8a2c4a5af7e5b0d9c812f73"
}
```

`id`, `name` and `version` are strings. `categoryId` is an integer, and `category` is a string or null. `expiryType` is `ONCE`, `NEVER` or `RECURRING`. `effectiveExpiryDate` is a date string or null. `renewalMode` is `MANUAL`, `AUTOMATIC` or null. `canRenew` is a boolean derived by Lapse for the item's current state. `version` is opaque and independent of the selected timezone or projected date window.

A list may specify both `from` and `to` for an inclusive range of at most 93 local calendar days. Use validated IANA `timezone` on list or detail. `X-Timezone` is also accepted, and it must agree if the query supplies the timezone. Otherwise the service uses the Lapse account timezone and defaults to UTC. The unfiltered list and detail apply ordinary Lapse effective dates. In a filtered list, Lapse chooses the first automatic occurrence in the requested range using the existing month-end and recurrence functions. An automatic item appears at most once per result set. Manual items use the outstanding date, once items use their fixed date, and never-expiring items do not match a range.

```bash
curl -G https://lapse.example.test/integrations/v1/items \
  -H "Authorization: Bearer $SYNTHETIC_ACCESS_TOKEN" \
  --data-urlencode from=2032-02-01 --data-urlencode to=2032-02-29 \
  --data-urlencode timezone=Asia/Bangkok --data-urlencode limit=20
```

## Schema, migration, and retention

`202611300001_jarvis_integration_v1.cjs` is additive. It creates the following protected PostgreSQL tables under `public`. All timestamps are `timestamptz`.

| Table | Data and ownership |
| --- | --- |
| `lapse_integration_clients` | Approved client ID, display name, exact redirect URI, secret digest, revision and active status. |
| `lapse_integration_subjects` | Pairwise UUID per unique Lapse account and client. Kept to preserve identity across relinking and removed on account deletion. |
| `lapse_integration_grants` | Account, client, scoped subject, account token version, expiry and revocation. The composite reference enforces subject ownership and one nonrevoked grant is allowed per account/client. |
| `lapse_integration_codes` | SHA-256 digest, account and client revision, exact callback, S256 challenge, scope, expiry and consume/grant checkpoint. |
| `lapse_integration_families` | One family per grant with expiry and revocation. |
| `lapse_integration_refresh` | SHA-256 digest, family and consumption time. Retains consumed digests while the family is usable to detect replay. |
| `lapse_integration_interactions` | Expiring hashed cookie, browser purpose, ownership/version and pending authorization parameters. |
| `lapse_integration_audit` | Account, client, event type and time. Contains no raw tokens, passwords, item data or authorization request bodies. |
| `lapse_integration_rate_limits` | Hashed rate buckets, counters and expiry. |

The item list reuses the existing owner, item kind and ID index. The migration adds a grant-revocation trigger on `master_users`. It does not rewrite existing rows or expiry schedules. Rollback removes only the integration schema and trigger and requires users to relink after reapplication. Use a separate maintenance window and approved database configuration for a deployed rollback. The operator command `node --env-file=.env scripts/integration-admin.mjs prune` deletes up to 500 expired rows per table each run. It removes expired interactions, codes and rate windows, grants expired or revoked more than seven days earlier with their token families, and audit entries older than 90 days. No maintenance scheduler is installed. Run this command periodically in an approved deployment and apply the deployment's backup retention policy.

## Local verification

The following commands run the existing API suites and the new delegated HTTPS suite against a disposable PostgreSQL 17 container. Use Node.js 24, pnpm and OpenSSL. From `lapse-api`:

```bash
docker run --rm --name lapse-integration-test-postgres \
  -e POSTGRES_PASSWORD=lapse-local-tests -e POSTGRES_DB=lapse_events_test \
  -p 127.0.0.1:55432:5432 -d postgres:17
docker exec lapse-integration-test-postgres pg_isready -U postgres -d lapse_events_test
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test && pnpm build
node scripts/test-local-db.mjs
docker stop lapse-integration-test-postgres
```

The runner creates a disposable local database, applies all current migrations, rolls back and reapplies only the integration migration, then gives the delegated suite its own clone so its catalog fixtures cannot change the legacy tests. The integration suite trusts its own ephemeral TLS certificate and exercises Lapse sign-in, consent, revocation and access to the live expiration model with synthetic accounts. The Event isolation test creates an owned Event through the same endpoint used by Android and checks that its ID and Event-only catalog entries are excluded from the delegation. Real device installation and JARVIS's live adapter are separate verification steps.

## Future write contracts

The deployed read-only contract grants only `items:read`. The following contracts are reserved for a separate reviewed implementation. All writes must require an explicitly scoped user grant and a durable idempotency key. The verified mutation result and payload digest must be stored atomically with the action. An identical retry returns the original result, a mismatching request returns a conflict, and an owner-bound bounded status lookup resolves ambiguous outcomes before any retry.

| Future scope | Route and concurrency |
| --- | --- |
| `items:create` | `POST /integrations/v1/items`. Accept either an active master item or a custom name plus active category. Use Lapse's existing typed expiry schedule, date-only validation and recurrence restrictions. |
| `items:update` | `PATCH /integrations/v1/items/:id`. Initially allow name and category only with `If-Match` carrying the latest opaque version. Schedule edits require a separate contract for `expectedRenewedThrough` and reset handling. |
| `items:renew` | `POST /integrations/v1/items/:id/renew`. Require `If-Match` plus `expected_expiry_date` equal to the current effective date and strictly later `new_expiry_date`. Recheck under the existing renewal transaction. |

The native Lapse app continues using its existing session and item endpoints. Connected applications are managed via the Lapse web interface in this release. No delegated deletion or time-of-day reminders are part of the contract.
