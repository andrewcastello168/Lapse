# Lapse Integration API for JARVIS

Third-party servers can create, list, read, update, renew, and delete owned expirations and events. Use the [OpenAPI 3.1 contract](lapse-integration.openapi.json) for request and response schemas. The examples here use an illustrative issuer and synthetic item information.

## OAuth connection

Lapse accepts confidential clients registered by an operator. The JARVIS backend holds the client secret and tokens. Begin OAuth in an authenticated JARVIS session. Store a one-use state and PKCE verifier for at most five minutes, bound to that JARVIS account, issuer, client and callback.

Redirect the user to the configured HTTPS issuer at `GET /oauth/authorize` with the following parameters.

```text
response_type=code
client_id=jarvis-integration
redirect_uri=https://jarvis.example.test/oauth/lapse/callback
scope=items:read items:create items:update items:delete
state=<22–256 base64url characters>
code_challenge=<unpadded base64url SHA-256 of the verifier>
code_challenge_method=S256
resource=urn:lapse:integrations:v1
```

URL-encode each parameter. Request only the scopes needed. The verifier must contain 43–128 RFC 7636 unreserved characters. The callback must exactly match registration. The audience parameter is optional and has only the value above. Users sign in and approve the requested permissions in Lapse. The Lapse interaction uses a Secure, HttpOnly, SameSite=Strict cookie and checks Origin and CSRF.

| Scope | Permission |
| --- | --- |
| `items:read` | List and read owned items and active catalogs, including event schedule details, notes and notification messages. |
| `items:create` | Create owned expirations and events. |
| `items:update` | Update owned items and reminders or explicitly renew an expiration. |
| `items:delete` | Delete owned items and cancel their future reminders. |

Check returned `iss` and atomically consume the matching `state` before handling `code` or `error=access_denied`. Codes are opaque, single-use and expire after 90 seconds. Exchange them with HTTP Basic and a form body. Credentials in the form body and JSON token requests are unsupported.

```bash
curl -u "$LAPSE_CLIENT_ID:$LAPSE_CLIENT_SECRET" \
  --data-urlencode grant_type=authorization_code \
  --data-urlencode "code=$LAPSE_CODE" \
  --data-urlencode "code_verifier=$PKCE_VERIFIER" \
  --data-urlencode redirect_uri=https://jarvis.example.test/oauth/lapse/callback \
  https://lapse.example.test/oauth/token
```

The response includes `access_token` (RS256 JWT), `refresh_token` (opaque), `token_type=Bearer`, `expires_in=600` and the canonical space-separated `scope`. Discovery and public keys are at `/.well-known/oauth-authorization-server` and `/.well-known/jwks.json`. When verifying a JWT, pin RS256, match `kid`, `typ=at+jwt`, the configured issuer, `aud=urn:lapse:integrations:v1`, and expected client and scopes, and validate `sub`, `iat` and `exp`. Use `GET /integrations/v1/identity` with the delegated token to bind the saved connection by `(issuer, subject)`. The pairwise subject is stable across relinks and omits account credentials and internal account IDs.

Refresh with the same token endpoint, Basic authentication, `grant_type=refresh_token` and `refresh_token`. An optional `scope` must be a subset of the current refresh token's scopes. Narrowing is carried forward on later rotations. Already-issued access tokens keep their scopes until expiry or grant revocation. The grant and refresh family expire after 30 days. Serialize refreshes per connection, replace the refresh token atomically and avoid automatically replaying a refresh with an unknown outcome. Reusing a consumed refresh token revokes the family and grant, including its replacements. Require relinking if the token exchange outcome is uncertain. Replaying an already-exchanged authorization code within its lifetime also revokes the resulting connection.

Store both tokens encrypted on the JARVIS server. Pin the configured HTTPS issuer, disable redirects for server-to-server calls, and keep secrets out of logs and browser storage. Unlink using `POST /oauth/revoke` with Basic authentication and form field `token` (access or refresh). Successful, unknown and already-revoked tokens receive an empty 200. Users can revoke a connection at `GET /account/connections`. Revoked grants, inactive clients/accounts and changes to the account token version invalidate delegated access. Both session systems continue to enforce their own token audience and permissions.

## Resource endpoints

All paths below are under `/integrations/v1`. Supply `Authorization: Bearer <access_token>`. Resource writes with bodies use `Content-Type: application/json` and accept up to 24 KiB. DELETE has no body. Responses use `Cache-Control: no-store`.

| Request | Scope | Success |
| --- | --- | --- |
| `GET /identity` | Any valid grant | 200 with `{subject, issuer}` |
| `GET /categories` | `items:read` | 200 with a page of category IDs and names |
| `GET /master-items` | `items:read` | 200 with a page of template IDs, names and category IDs |
| `GET /items` | `items:read` | 200 with `{items, nextCursor}` |
| `GET /items/{id}` | `items:read` | 200 with the item and its `ETag` |
| `POST /items` | `items:create` | 201 with `{id, version}`, `ETag` and `Location` |
| `PATCH /items/{id}` | `items:update` | 200 with `{id, version}` and `ETag` |
| `POST /items/{id}/renew` | `items:update` | 200 with `{id, version}` and `ETag` |
| `DELETE /items/{id}` | `items:delete` | 204 |

New grants with `items:read` include both kinds. Existing grants from the read-only release retain the original expiration-only response schema until the user consents again. Those grants exclude events by ID and hide the new fields. Mobile routes, session tokens and reminder preferences continue to use the existing services.

List filters include `kind=ALL|EXPIRATION|EVENT`, `categoryId`, and paired inclusive `from` and `to` dates of at most 93 calendar days. Use `timezone` or the `X-Timezone` header for list dates and expiration display status. They must agree if both are sent. The fallback is the account timezone, then UTC. Event recurrence uses the event's stored IANA timezone. A matching event appears once per page result, even if it has several overlapping occurrences. Expiration ranges select the next occurrence within the window for automatic recurrence. Manual items use the outstanding confirmed date or anchor, and `NEVER` items are excluded from date-filtered results.

Page limits are 1–20, with 20 as the default. Pass `nextCursor` back as `cursor` with the original filters until it is null. A date-filtered page can be empty with a non-null cursor because candidate scans are bounded. Categories and templates are ordered by numeric ID; items by UUID. Discover templates with `/master-items?kind=EVENT` or `kind=EXPIRATION`. Templates default to expirations. Categories default to all active mappings for new grants.

### Create and update

For custom items send an active category ID (`mcId`) and `itemName`. For templates send the active template ID (`miId`) for the chosen kind. Use the catalog to look up IDs. An example timed event body follows.

```json
{
  "itemKind": "EVENT",
  "itemName": "Follow-up appointment",
  "mcId": 10,
  "repeatMode": "RECURRING",
  "recurrenceDays": 7,
  "notes": "Bring the previous results",
  "notificationMessage": "Leave for the appointment",
  "reminderTimes": [5, 60],
  "event": {
    "startDate": "2032-03-06",
    "startTime": "21:05",
    "allDay": false,
    "timezone": "Asia/Jakarta"
  }
}
```

The five-minute reminder is due at 21:00 in the event's timezone and the sixty-minute reminder at 20:05. For all-day events use `allDay: true` and optionally `event.reminderTime` (a local `HH:mm`). With no override the scheduler uses existing date-only defaults. For expirations send `expiryType` (`ONCE`, `NEVER`, or `RECURRING`) and an `expiryDate` when applicable. Recurring expirations support `renewalMode` and the same combined year, month and day recurrence fields as the app. `reminderTimes` uses integer minutes before timed events (0–525600), or integer days before all-day events and expirations (0–365). Omit the field on PATCH to preserve the current setting. Explicit `null` inherits defaults, `[]` disables and an array replaces the offsets. Existing device eligibility, global notification settings and conditional scheduler behavior apply.

Send only changed fields in PATCH. If replacing `event`, send the full nested event details, including its original timezone unless deliberately changing it. Read responses include the stored duration and anchor occurrence so a client can reconstruct a nested event update. For notes and custom notification messages use `null` or an empty string to clear. Item kind and template ID cannot be edited. When changing an expiration schedule would reset an existing manual confirmation, include `resetConfirmation: true` and the prior `expectedRenewedThrough`. For explicit renewal send `expected_expiry_date` equal to the current outstanding date and a strictly later `new_expiry_date`. Renew supports one-time and manually renewed expirations. Recurring renewals preserve the original recurrence anchor.

### Safe writes and retries

- Each write requires an `Idempotency-Key` of 8–128 URL-safe characters. Generate one unique key per logical action. Retain it in JARVIS until the outcome is known, and reuse it with the same method, path, body and precondition after ambiguous transport failures.
- PATCH, renew and DELETE require the current quoted `If-Match` value from a detail or successful write. Missing preconditions return 428, stale versions return 412, and reuse of a key with different contents returns 409. Use a new key for a new operation or an intentional retry with a changed body or ETag.
- The database commits the item and receipt in one transaction. An identical retry returns the original status and receipt with `Idempotency-Replayed: true`, even after a subsequent edit or deletion. The caller still needs a valid scoped token. Receipts contain only ID, version and status. For latest state, read the item separately.
- Treat 401 as missing or invalid token, 403 as missing scope, and 404 as missing or other-owned item. 400 covers invalid query, DTO or business inputs. 413 and 415 indicate body size and content-type failures. On 429 honor `Retry-After`. For an ambiguous 5xx retry the same idempotent operation with backoff. Resource errors use `{error}` or `{statusCode, message}`. The OpenAPI document describes both shapes.

## Deployment and database

Apply `202611300001_jarvis_integration_v1.cjs` if absent, then `202612010001_integration_item_crud.cjs` using the Lapse migration runner before releasing this API. The CRUD migration preserves old grant scope and visibility. It adds a per-client scope allowlist, a grant/code resource version, a refresh scope, an item ID on audit entries and one protected idempotency table. It does not migrate Items or modify existing reminders. After write traffic, the migration refuses rollback while incompatible scope records or receipts exist. Disable the write-enabled client and investigate before considering a rollback.

| Variable | Purpose |
| --- | --- |
| `LAPSE_INTEGRATION_ISSUER` | Exact public HTTPS origin, no path or trailing slash. Optional on hosted Vercel where system variables supply the domain. |
| `LAPSE_INTEGRATION_PRIVATE_KEY` | Base64 PEM RSA key of at least 2,048 bits, separate from the mobile session signing key. |
| `LAPSE_INTEGRATION_TLS_PROXY` | Immediate trusted TLS proxy IP on self-hosted servers. Leave unset on hosted Vercel or direct TLS. |
| `LAPSE_INTEGRATION_CLIENT_ID`, `LAPSE_INTEGRATION_CLIENT_NAME` | Operator command only. Approved client identity and consent display name. |
| `LAPSE_INTEGRATION_CLIENT_SECRET` | Operator command only. Independent 32 random bytes as unpadded 43-character base64url. |
| `LAPSE_INTEGRATION_REDIRECT_URI` | Operator command only. Exact registered HTTPS callback. |
| `LAPSE_INTEGRATION_CLIENT_SCOPES` | Operator command only. Defaults to `items:read`. Set the space-separated scopes the approved client may request. |

From `lapse-api`, build and run `node --env-file=.env scripts/integration-admin.mjs register` against the intended database. An identical registration is idempotent. Changing client credentials, callback or scope configuration revokes existing grants and invalidates pending interactions. Ask the user to consent again. Use `scripts/integration-admin.mjs disable` with the approved client ID to disable it. Enable hosted Vercel system environment variables and use `lapse-api` as the project root with Node.js 22.x or 24.x. The derived issuer uses `VERCEL_PROJECT_PRODUCTION_URL` for production or `VERCEL_BRANCH_URL` with `VERCEL_URL` as fallback for preview. Use an explicit issuer to select a different HTTPS domain. Use an isolated database and signing key in Preview. Allow the required browser and backend paths through deployment protection. Check discovery and direct HTTPS access on the selected host before connecting JARVIS. [NestJS on Vercel](https://vercel.com/docs/frameworks/backend/nestjs)

OAuth state, request rate buckets, grant checks, idempotency and write audit data persist in PostgreSQL across instances. Resource budgets are 120 calls per pairwise subject and 1,200 per peer per minute, with a separate 30-write limit per subject per minute. Keep integration tables unavailable to Supabase Data API roles. Ensure ingress does not collect auth headers, cookies, request URLs with secrets, bodies or redirect destinations. Use the existing `node --env-file=.env scripts/integration-admin.mjs prune` command to clean expired grants, interactions, codes and rate windows and audit entries older than 90 days. Receipts remain linked to the account and registered client to prevent a delayed retry from creating duplicates. They are deleted on account deletion. No scheduler or extra infrastructure is installed for this API.

## Isolated verification

Use OpenSSL, Node.js, pnpm, and a dedicated PostgreSQL 17 instance. Run these commands from `lapse-api`.

```bash
docker run --rm --name lapse-integration-test-postgres -e POSTGRES_PASSWORD=lapse-local-tests -e POSTGRES_DB=lapse_events_test -p 127.0.0.1:55432:5432 -d postgres:17
docker exec lapse-integration-test-postgres pg_isready -U postgres -d lapse_events_test
pnpm typecheck
pnpm lint
pnpm test
pnpm build
node scripts/test-local-db.mjs
docker stop lapse-integration-test-postgres
```

The test runner connects only to loopback and does not load the production environment file. It installs current migrations, tests clean integration rollback and reapplication, checks legacy row invariants and deletes its disposable databases after the suite. The OAuth tests use a real loopback HTTPS listener, PostgreSQL and Lapse authentication with isolated fixture accounts. For JARVIS rollout, implement or configure its live adapter against this contract, register the exact callback, then verify consent and all four scoped actions against a separately configured nonproduction issuer.
