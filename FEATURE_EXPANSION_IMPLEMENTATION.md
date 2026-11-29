# Feature expansion implementation — 2026-11-28

## Performance and notification stabilization — 2026-11-29

The reported appointment had enabled reminders, 5-minute and on-time rules, and a due pointer. Its protocol-2 Android installation had an empty `scheduled_ready_at`. Cron therefore produced idle runs and the event had no claim or Expo ticket. The same installation had two successful test-push provider receipts because the manual action does not require scheduled handoff. The previous client waited for a local test-receipt marker before acknowledging scheduled delivery.

The updated client performs handoff after it confirms OS permission, hosted configuration and registration, and clears its local reminder queue. A test push is optional. A single flight handles device sync, and a failed or ambiguous acknowledgement keeps the established transport. Hosted Edge owns scheduled delivery after handoff. Local reconciliation is the fallback, uses a content fingerprint, and changes only reminders with changed identifiers or content. Item changes in server mode rely on the database’s existing pointer invalidation. Event notification taps recognize the event reminder identifier and open the owned item.

Home combines upcoming events and expirations in chronological order above Categories. The appointment form keeps the event details and reminder choice up front, with optional scheduling details and notification text collapsed. New accounts default to 15 minutes before timed events and one day before expirations. Existing choices are preserved. Reminder selectors support None, named presets and readable custom units, with additional reminders added explicitly.

Browser measurements used the same live NestJS and Supabase data, with an isolated notification transport for the browser runs. Three interleaved runs per build with browser asset caching disabled provide the saved-account medians. The saved view is account- and timezone-scoped, excludes private notes and notification text, and expires after 15 minutes.

| Path | Before | After | Requests before → after |
| --- | ---: | ---: | ---: |
| Saved-account Home startup | 1,048 ms | 862 ms | 12 → 6 |
| Open Items | 373 ms | 376 ms | 3 → 0 |
| Open Calendar | 383 ms | 380 ms | 1 → 1 |
| Return to Home | 480 ms | 134 ms | 4 → 0 |
| API local reminder plan | 688 ms | 470 ms | One request in both runs |

The first visit without a saved item view was 1,388 ms before and 1,290 ms after in one browser run. These measurements describe the browser and API paths. A physical Android timing trace remains pending.

Applied `202611290001_reminder_stability.cjs` after validating the encrypted backup `docs/.release-backups/lapse-before-stabilization-20261129-131039.pgdump.dpapi`. Deployed `notifications` v11. The service-role-only preference write skips unchanged values, including the delivery pointer. Verified existing account defaults and the live no-op write. The active minute job still calls Edge only for due work. A daily SQL-only job retains seven days of Lapse Cron history. The hourly dispatcher remains inactive.

The original NestJS and Expo services were restarted on ports 3000 and 8081. Development resolves the API from the Metro hostname without editing the mobile environment file. Production mode uses `EXPO_PUBLIC_PRODUCTION_API_URL`, which still needs a deployed API origin in this checkout. Local checks passed 50 API unit tests, 23 database and HTTP tests, 45 mobile and Edge tests, typechecks, lint, Nest build, Deno checks and Android, iOS and web exports. The deployed worker remained healthy while the Android installation awaited handoff. A fresh scheduled test on the handset must follow a reload of the updated development build.

## Original checkout integration — 2026-11-29

The original Lapse checkout now contains the complete feature on `main` as local changes. The original worktree remains available as a reference. The implementation and verification details below record the initial development run.

### Live release — 2026-11-29

- Verified the linked Supabase target against the API configuration. With no completed managed backups or point-in-time recovery available, exported the entire `public` schema and data to `docs/.release-backups/lapse-public-pre-expansion-20261129-110013.pgdump.dpapi`. Verified archive contents and decoding, and tested the Windows current-user encryption round trip.
- All three feature migrations below applied in Knex batch 5. Full original-column fingerprints match across nine tables, including both users, all three expiration items, the existing catalogs, and existing notification preferences and records before scheduler maintenance. Verified 12 RLS-protected tables, 13 service-role RPC grants, 11 constraints, six indexes, and the seven event templates.
- Deployed `notifications` version 9. The live worker uses the original custom JWT and the Vault Cron credential. Runtime probes verified authentication, token-version eligibility, ownership, and the disabled-dispatch response. One remote test push was accepted by Expo and returned a successful provider receipt. Replaying the same request created no second send attempt.
- `lapse-notifications-minute` is active and uses protocol 2. The hourly job remains inactive. Both scheduling flags are enabled. Two live Cron runs succeeded. A due run cleared an expired pending-receipt state through Edge with zero sends, and an idle run skipped the HTTP call. Cron evaluates the indexed condition 1,440 times per day. No new service or paid plan was enabled.
- The device acknowledges scheduled delivery after clearing its local queue, and the server excludes reminder times before that handoff. Old clients and unacknowledged installs retain local reminders. Terminal retention and the idle check use the same eligibility rule. Physical scheduled delivery remains to be observed on a device that has completed handoff.
- Nest runs on port 3000 and Expo Metro on port 8081 from the original checkout, with the existing Supabase configuration. The mobile `.env` LAN address is stale. This Metro process uses `http://10.32.32.98:3000` while the file remains intact. A clean Metro restart served the Android manifest, bundle and font over the LAN with the correct API and project. The disposable services were stopped and the generated export and browser profile were removed.

### Final verification

The original checkout passed 50 API unit tests, 22 PostgreSQL and HTTP tests, 42 mobile and Edge-handler tests, both typechecks and lint runs, the Nest build, the Deno import/type check, and Android, iOS and web exports. Browser checks covered event creation and editing, reminders, custom expiration, and visibility on Home, Items, Calendar and Timeline. The Supabase-backed local API passed legacy reads with an existing account plus catalog, event create/edit/delete, weekly recurrence, upcoming status, Kathmandu time, notes and notification-content separation, reminder planning, timeline and expiration renewal with a temporary account. The temporary account and its data were removed after verification.

## Initial worktree implementation

Implemented on `feature/event-expansion`, based on `8c69e59`, in `.worktrees/event-expansion`. This is working application code for the three approved phases, using Option B from `docs/FEATURE_EXPANSION_ARCHITECTURE_ASSESSMENT.md`.

The initial implementation took place before the integration and live release recorded above. Its physical QA document was compared to the initial copied version (SHA-256 `53CB99A11ABB9E3C648E6423F2F0CEA2334A45A6684A1B1017544FF82FEB7777`). The worktree used its own test database and a copy of the existing Android client configuration for bundle validation.

## Implemented behavior

### Phase 1

- Optional multiline `notes`, normalized plain text, maximum 4,000 Unicode code points.
- Separate optional `notification_message`, maximum 300 code points / 1,200 UTF-8 bytes. Blank text restores the existing transport's default message.
- Predefined and custom expiration creation/edit/detail support both fields. Notes never become notification content automatically.
- Nest local plans, the retained Nest remote implementation, and Edge use the same notification-content helper. Existing default expiration wording is preserved.
- Optional optimistic versions for existing expiration clients; the updated mobile editor sends the version. Legacy clients remain compatible. Manual renewal and confirmation behavior are preserved.

### Phase 2

- Shared owned `user_items` plus one-to-one `user_item_events`; no parallel owned-item or catalog system.
- Existing categories, master IDs and catalog-backed/user-created items are preserved. Category/type and item/template associations support multiple types.
- Existing expiration catalog associations have empty defaults. Event templates add Meeting, Interview, Appointment, Birthday, Anniversary, Travel schedule, and Personal event. Work and Personal are appended if absent; Others and Travel support both types. New categories reuse the existing Others artwork path rather than inventing an asset filename.
- Once, daily, weekly, monthly, yearly, and combined custom recurrence. All event occurrences derive from the immutable original civil start and the existing anchored month/year/day arithmetic.
- Timed events: start date/time, pinned IANA timezone, optional end, location and HTTPS meeting URL. All-day events: civil date span and explicit reminder clock.
- Event names remain editable for template-backed events. Expiration template naming behavior is unchanged.
- Server-derived upcoming/ongoing/ended status, bounded overlapping current occurrences, next occurrence, original/anchor occurrence, UTC start/end instants.
- Type selection in the existing add flow, common category/template/custom navigation, native date/time controls, searchable timezone selection, event detail/edit/delete, dashboard section, item search/type/status filters, calendar spans, timeline, and offline Help updates.
- Existing expiration detail/renewal UI is retained. The shared detail route resolves the type before rendering event or expiration controls.

### Phase 3

- New local-plan endpoint resolves all effective item rules in one request. An override can select offsets absent from account defaults. Disabled items are excluded.
- Local scheduling fingerprints include rendered title/body. Message-only edits refresh queued content; notes-only edits do not. Explicit deletion/disable cancels owned local entries. Failed plan reads preserve the existing queue.
- Timed event offsets use minutes; all-day offsets use calendar days and the event's reminder clock. Presets plus up to ten custom offsets are available on event details. Defaults are 15 minutes and on-the-day respectively.
- Existing per-item preferences hold one indexed `next_due_at`, generation, lease and bounded device cursor per event. There are no future occurrence records or new scheduling tables.
- Edits to schedules, notification content, item rules, effective global event defaults or eligible registrations invalidate pointers transactionally. Notes-only writes do not. Generation checks reject stale claims/completions.
- New service-role-only RPCs lease due work using `SKIP LOCKED`, page five devices at a time, atomically claim per occurrence/rule/device, and complete pointers. A fixed cutoff and carried retry time prevent paging from losing intervening work or earlier-page retries.
- Five devices allow up to twenty all-day catch-up plans around clock changes without exceeding 100 provider messages. Event processing is bounded to five pages, within the existing ten-page/18-second loop budget. Bounded HTTP calls can extend the total invocation beyond that soft budget.
- Expiration RPC signatures and logical keys are preserved; they now explicitly exclude event rows. Existing token-version eligibility, leases, receipt states and provider error handling remain.
- Event keys include owner, item, schedule revision, occurrence index, offset unit and value. Known rate failures have at most three attempts, spaced by at least 45 seconds. Unknown acceptance is not blindly resent.
- Receipt checks are throttled to fifteen minutes. Cleanup removes at most 200 terminal inbox records per invocation after 90 days, retaining active claims, retries and pending receipts. Expired retries become terminal before cleanup.
- A **prepared, inactive** conditional one-minute Cron SQL file checks indexed due work before HTTP. It uses the existing Vault destination and Cron credential. It has not been executed.

## Selected policies and trade-offs

1. Timed recurrence keeps the original local clock in its pinned timezone. Optional timed duration is elapsed seconds, applied to each resolved start. All-day duration is calendar days, with an exclusive calculated end; the form's last-day input is inclusive. Optional end omitted means a point event, ended from its start instant.
2. Initial nonexistent timed clocks are rejected. Ambiguous clocks use the visible Earlier/Later choice (Earlier by default), including the first selected end. Future DST gaps shift forward by the gap. Completely deleted civil dates are skipped without changing the anchor. Month-end/leap-day recurrence uses the existing clamp policy.
3. Duration is bounded to 366 days. Per-event occurrence work is bounded; timelines retain the one-year window and 100,000 aggregate work limit. V2 owned-item calculation refuses more than 10,000 candidates and asks for category/search narrowing. Very large personal libraries need further query optimization before raising that limit.
4. Timed reminder recovery expires ten minutes after the planned send, or at the event end if sooner. All-day recovery expires after 24 hours or at the event end if sooner. Existing expiration recovery remains two hours. Older missed reminders are skipped rather than flooded after an outage.
5. All-day reminder offsets are civil days, not fixed 24-hour subtraction. Event reminders ignore the account's expiration delivery hour and use the event zone; expiration behavior keeps the account zone/hour.
6. Notification defaults are initially fixed at 15 minutes / on the day, with item overrides. No new global event-preferences editor was introduced.
7. A generation counter supplies cache invalidation instead of a redundant fingerprint string. `next_due_at=NULL` means no future delivery; an invalidation schedules recalculation now. No separate cache-state column is needed. Engine/TZ-data policy upgrades must explicitly invalidate these caches in a reviewed forward migration; they must never change anchors.
8. Meeting URL accepts HTTPS without embedded credentials. Notes are rendered as plain text. Location, URL and notes are excluded from push content unless the owner deliberately types information into the separate message field.
9. One pinned backend/Edge dependency, `@js-temporal/polyfill@0.5.1`, handles gap/fold/civil-day semantics. Mobile has no added dependencies. TypeScript rewrites shared `.ts` import extensions for emitted Node code; Deno imports the exact source through its import map.
10. Existing hourly QA remains separate. Event capability adds `EVENT_PUSH_ENABLED`, default false, and a V2 registration handshake. Feature local handoff markers use a separate key. The feature client remains local until **both** scheduling and event capability are enabled and verified registration/receipt conditions succeed. An older worker is unregistered before returning to local fallback; ambiguous failures keep server mode to avoid duplicates.

## Migration contents

| Migration | Contents |
| --- | --- |
| `lapse-api/migrations/202611280001_item_content.cjs` | Nullable notes/message and database text bounds. |
| `lapse-api/migrations/202611280002_events.cjs` | Type discriminator, versions, type-aware schedule checks, event subtype, catalog applicability/templates, additive event seeds, event preferences and deferred cross-table integrity checks. |
| `lapse-api/migrations/202611280003_event_delivery.cjs` | Reads `migrations/sql/event-delivery.sql`: indexed pointers, generation invalidation, protocol registration, leasing/claims/completion, receipt throttling and retention; upgrades legacy RPC filtering. |

All three use forward migrations. Down migrations deliberately refuse to erase populated event data/history. Existing columns/IDs/expiration anchors/renewal confirmations are not backfilled with new schedules. New catalog records receive normal identity IDs. New tables enable RLS, deny anonymous/authenticated table access and preserve service-role CRUD. Privileged functions have a fixed empty search path and service-role-only execution.

The disposable PostgreSQL 17 fixture includes the pre-Knex master schema, enum, legacy checks, 10 category IDs, 40 original master IDs, and representative once/never/manual recurring records. All eight historical-plus-feature migrations are applied. Original ID/owner/anchor/confirmation/component projections are compared before/after. This is evidence against the reconstructed inspected schema, not a production migration rehearsal on a copy of every live row. Review any new manual schema changes before release.

Legacy REST routes remain expiration-only; old responses and `/reminders` remain available. Deploying an **older binary** after allowing event writes is not a safe rollback plan merely because old routes are compatible. Use the reviewed new backend or a forward compatibility fix; never delete event rows to roll back.

## API additions

| Route | Behavior |
| --- | --- |
| `GET/POST /v2/user-items` | Paginated shared item list / typed creation. List excludes private notes. |
| `GET/PATCH/DELETE /v2/user-items/:id` | Owned detail, typed edit, deletion. Events require `expectedVersion` on edits. Type/template identity is immutable. |
| `POST /v2/user-items/preview` | Shared typed preview. |
| `GET /v2/catalog?kind=EVENT&categoryId=…` | Applicable event categories or templates. EXPIRATION is also accepted. |
| `GET /v2/timeline` | Existing date-window/pagination convention with typed event occurrences and spans. |
| `GET /v2/reminders?offsets=7,1,0&hour=9` | Authoritative bounded local plan with per-item rules and rendered content. Client settings support fallback during failed remote preference sync. |
| `GET/PATCH /v2/user-items/:id/reminders` | Event rule modes INHERIT/OVERRIDE/DISABLED; offsets have explicit DAY/MINUTE units. |

JWT ownership, Argon2, existing refresh/session behavior, images, expiration renewal endpoints and existing API envelopes remain. Edge preference writes now explicitly select writable fields: extra nested request fields cannot override JWT-derived ownership or persist arbitrary columns. The regression test verifies this without contacting production.

## Verification

| Check | Result |
| --- | --- |
| API TypeScript | Passed. |
| API lint | Passed without warnings. |
| Nest build | Passed. |
| API unit suites | 50 tests passed across 16 files. |
| Local migration/HTTP/security/atomic delivery suites | 22 tests passed across 3 files. |
| Mobile TypeScript and lint | Passed. |
| Mobile/service/Edge-provider/reconciliation suites | 41 tests passed. |
| Android, iOS and web export | Passed; Android/iOS Hermes bundles and 22 static web routes generated locally. This was not an EAS/native build. |
| Deno Edge type/import check | Passed in an ephemeral local Deno 2.9.8 container, including the pinned Temporal npm import and shared modules. No Edge server was started or deployed. |
| Browser interaction | Passed real template creation, weekly recurrence, notes/message persistence, item offsets and editing against the disposable API, at 360px in light/dark mode. No horizontal page overflow or uncaught runtime exceptions. |
| Physical Android/iOS / real remote event delivery | **Pending.** No device evidence was produced in this task. |

Coverage includes once boundaries, current/next recurrence, overlapping occurrences, month ends, leap years, New York gaps/folds, Lord Howe shifts, Kathmandu fractional offset, a skipped Apia date, elapsed vs civil duration, unsafe URLs, text bounds/privacy, item overrides, stale writes, ownership, RLS/grants, concurrent leases, per-device idempotency, device pagination, indexed idle checks and retention.

The first checks exposed incomplete old query mocks, a test-fixture column typo, lint issues, a test type annotation and a browser harness selector missing checkboxes; these were corrected and the checks rerun. The first native export warned about the missing ignored Android client file; the unchanged existing file was then copied into this worktree and the final all-platform export passed without that warning. Negative SMTP unit fixtures intentionally emit configuration-error log lines. Remaining tool output includes informational Node type-stripping/NO_COLOR, Vite plugin and unsupported web push-listener notices.

### Reproduce locally

From the original project checkout, with dependencies installed:

```powershell
Set-Location '.\lapse-api'
pnpm.cmd typecheck
pnpm.cmd lint
pnpm.cmd test
pnpm.cmd build
docker start lapse-events-feature-8c69e59
pnpm.cmd exec node scripts/test-local-db.mjs
```

`test-local-db.mjs` forces loopback port 55432 and dummy credentials, creates a random `lapse_events_test_<hex>` database, ignores production `.env`, and drops only its own temporary database in `finally`. It refuses other targets. If recreating the test container is necessary, use the documented local-only fixture parameters in that script; do not point it at Supabase.

```powershell
Set-Location '..\lapse-mobile'
pnpm.cmd typecheck
pnpm.cmd lint
pnpm.cmd test
pnpm.cmd exec node scripts/export-feature-bundles.cjs
```

The export helper disables dotenv and embeds only dummy loopback endpoints. These are verification artifacts, not release bundles. Browser screenshots are in `lapse-mobile/.expo/feature-ui/`. The optional browser harness needs a separate hidden Chrome debugging endpoint on 9333, the static feature server on 8083, and `test-local-db.mjs --serve` on 3199. It creates only a dummy local account. It never reuses the regular QA API or Metro port.

## Physical-device follow-up and historical rollout gates

The live release above supersedes the rollout steps below. For physical follow-up, load the updated JavaScript in the existing Android development build and use the device's delivery status to verify handoff and an empty local queue. Create a near-future event with an on-time reminder and verify one display and the notification tap. The hosted provider receipt only confirms carrier acceptance. Test iOS separately when an iOS development device is available.

1. Use a separate device test window if the scheduled-expiration QA session is still in progress. The disposable feature database isolates server data. The installed native app shares its device storage and OS notification queue across test sessions.
2. For local feature UI/fallback testing, start the disposable API with `pnpm.cmd exec node scripts/test-local-db.mjs --serve` after `pnpm.cmd build`. With Android USB debugging connected, run `adb reverse tcp:3199 tcp:3199` and `adb reverse tcp:8084 tcp:8084`. In the feature mobile directory use:

   ```powershell
   $env:EXPO_NO_DOTENV='1'
   $env:EXPO_PUBLIC_API_URL='http://127.0.0.1:3199'
   $env:EXPO_PUBLIC_SUPABASE_URL='http://127.0.0.1:59999'
   pnpm.cmd exec expo start --dev-client --localhost --port 8084
   ```

   Use the existing matching development build and the local dummy login printed by the harness. Edge sync is intentionally unavailable in this local-only setup; do not interpret that as a production authentication regression. Validate local queue behavior after fallback reconciliation completes. For reliable Windows cleanup, run `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3199/__feature-test/stop -Headers @{'x-lapse-local-fixture'='stop'}` from another terminal. This endpoint exists only in the guarded local fixture helper, not the application. Ctrl+C also requests cleanup. Forced shell/process termination on Windows can bypass `finally`; any remaining temporary database belongs only to the dedicated local test container. The implementation run verified and removed its own leftover demo database, and stopped its temporary API/static/browser services and dedicated PostgreSQL test container.
3. Check predefined/custom expirations and events, notes/message blank/clear/edit limits, multiline keyboard scrolling, back/cancel/error retention, long names, small screens, large text, dark mode, safe areas, native date/time pickers, timezone search, end dates, recurrence shortcuts/custom intervals, detail states, meeting links, Home/Items/Calendar/timeline and past-event filters.
4. Inspect the actual OS queue: override to offsets outside the account defaults, disable an item, edit only the message, edit only notes, delete, sign out, deny permission, restore permission and simulate an API outage. Record identifiers, planned times and counts without tokens. Check foreground/background/terminated delivery and notification taps.
5. **Remote feature testing is blocked on explicit release approval**, not on unfinished deployment automation. Review/apply the three migrations to a designated approved test target, restart the feature API, and redeploy the feature Edge code plus shared domain modules/import map. Keep `SCHEDULED_PUSH_ENABLED=false`, `EVENT_PUSH_ENABLED=false` and every Cron job inactive during these checks. Verify RLS, grants, schema exposure, JWT ownership, protocol-2 registration and a disabled-dispatch response before any send.
6. After the existing expiration QA is completed and an isolated controlled event test is approved, inspect Vault and create the prepared minute job **inactive** using `supabase/scheduler/event-minute-job.inactive.sql`. Do not run hourly and minute jobs together. Enable event capability and scheduling only for the approved controlled test; verify successful feature registration/receipt handoff and an empty local Lapse queue before stopping NestJS/Metro. Test a near-future point/span event at offsets 5/0, an all-day event and recurrence. Record DB claim/receipt evidence separately from actual device presentation. Verify duplicate suppression, crash/retry behavior and original anchors. Return the minute job to inactive and restore both flags false after the controlled test unless permanent operation is explicitly approved.
7. Enable permanent scheduling only after physical results pass and the owner approves. The conditional minute query wakes 1,440 times/day, but idle work does not enqueue HTTP. Actual due volume, provider quotas and Supabase/Expo free-tier limits still require monitoring; no paid infrastructure was introduced and unlimited free throughput is not promised.

### Remaining limits

- Physical picker, keyboard, notification timing, Doze/battery restrictions, terminated-app behavior, tap navigation, iOS credentials and feature remote handoff are unverified on hardware. Browser/automation/bundles cannot establish these.
- The fallback queue remains the nearest 60 notifications. It refreshes while the app is active/on foreground or mutation; it cannot replenish indefinitely while the app stays terminated. Autonomous remote delivery supplies that capability after its release gates pass.
- Minute delivery is best effort: Cron, network, Expo/FCM and OS handling add latency. There is no exact-alarm or sub-minute guarantee and no new native exact-alarm permission.
- Very large libraries hit the documented calculation/work limits. Dispatcher leases and cursors keep work bounded, but this is not an unlimited-load benchmark.
- Live Supabase migration compatibility, deployed Deno runtime/TZ data, production quotas and real remote event delivery remain release checks. The local Deno check is not proof of the deployed version.

## Loading the changes

- **API restart:** required after the approved target migrations; existing API must understand event subtype constraints before event writes.
- **Metro reload/restart:** use the feature Metro instance in the original checkout to load the updated JavaScript. Keep any scheduled-expiration QA session on its existing endpoint until its device test is finished.
- **Edge redeployment:** required for custom remote messages, ownership whitelist, protocol-2 registration and event dispatch/retention. None was performed.
- **EAS/native rebuild:** no new native dependencies, permissions, icons or native configuration were introduced. A matching existing development build should load the JS changes through Metro; a new native rebuild is not required by this change itself. Verify on that build. No EAS Build was triggered.

## File inventory

The inventory below lists changed tracked files and new source/test/runbook files in the feature worktree. Generated/ignored exports, screenshots, copied documentation/client configuration and dependency directories are excluded.

- `FEATURE_EXPANSION_IMPLEMENTATION.md`
- `lapse-api/migrations/202611280001_item_content.cjs`
- `lapse-api/migrations/202611280002_events.cjs`
- `lapse-api/migrations/202611280003_event_delivery.cjs`
- `lapse-api/migrations/sql/event-delivery.sql`
- `lapse-api/package.json`
- `lapse-api/pnpm-lock.yaml`
- `lapse-api/scripts/local-feature-api.mjs`
- `lapse-api/scripts/test-local-db.mjs`
- `lapse-api/src/categories/categories.service.spec.ts`
- `lapse-api/src/categories/categories.service.ts`
- `lapse-api/src/expiration/events.spec.ts`
- `lapse-api/src/expiration/events.ts`
- `lapse-api/src/expiration/models.ts`
- `lapse-api/src/expiration/notification-content.ts`
- `lapse-api/src/items/items.service.spec.ts`
- `lapse-api/src/items/items.service.ts`
- `lapse-api/src/notifications/item-reminder-plan.ts`
- `lapse-api/src/notifications/notifications.service.ts`
- `lapse-api/src/timeline/query-timeline.dto.ts`
- `lapse-api/src/timeline/timeline.service.ts`
- `lapse-api/src/user-items/dto/create-user-item.dto.ts`
- `lapse-api/src/user-items/dto/tracked-item.dto.ts`
- `lapse-api/src/user-items/dto/update-user-item.dto.ts`
- `lapse-api/src/user-items/tracked-items.controller.ts`
- `lapse-api/src/user-items/tracked-items.service.ts`
- `lapse-api/src/user-items/tracked-timeline.controller.ts`
- `lapse-api/src/user-items/tracked-timeline.service.ts`
- `lapse-api/src/user-items/user-items.module.ts`
- `lapse-api/src/user-items/user-items.service.ts`
- `lapse-api/test/app.e2e-spec.ts`
- `lapse-api/test/events.e2e-spec.ts`
- `lapse-api/test/fixtures/legacy-schema.cjs`
- `lapse-api/tsconfig.json`
- `lapse-mobile/scripts/check-feature-ui.cjs`
- `lapse-mobile/scripts/export-feature-bundles.cjs`
- `lapse-mobile/scripts/push-device.test.cjs`
- `lapse-mobile/scripts/push-edge.test.cjs`
- `lapse-mobile/scripts/reminders.test.cjs`
- `lapse-mobile/scripts/serve-feature-web.cjs`
- `lapse-mobile/src/app/(tabs)/calendar.tsx`
- `lapse-mobile/src/app/(tabs)/index.tsx`
- `lapse-mobile/src/app/(tabs)/items.tsx`
- `lapse-mobile/src/app/add-flow.tsx`
- `lapse-mobile/src/app/categories.tsx`
- `lapse-mobile/src/app/help.tsx`
- `lapse-mobile/src/app/item/[id].tsx`
- `lapse-mobile/src/app/notifications.tsx`
- `lapse-mobile/src/app/timeline.tsx`
- `lapse-mobile/src/components/event-details.tsx`
- `lapse-mobile/src/components/event-fields.tsx`
- `lapse-mobile/src/components/event-reminders.tsx`
- `lapse-mobile/src/components/event-row.tsx`
- `lapse-mobile/src/components/event-timezone-picker.tsx`
- `lapse-mobile/src/components/item-content-fields.tsx`
- `lapse-mobile/src/components/item-row.tsx`
- `lapse-mobile/src/components/occurrence-row.tsx`
- `lapse-mobile/src/context/notifications.tsx`
- `lapse-mobile/src/hooks/use-tracked-items.ts`
- `lapse-mobile/src/services/api.ts`
- `lapse-mobile/src/services/notifications.ts`
- `lapse-mobile/src/services/push-device.ts`
- `lapse-mobile/src/services/reminder-diff.ts`
- `lapse-mobile/src/types/models.ts`
- `lapse-mobile/src/utils/guidance.ts`
- `supabase/functions/notifications/deno.json`
- `supabase/functions/notifications/handler.ts`
- `supabase/functions/notifications/index.ts`
- `supabase/scheduler/event-minute-job.inactive.sql`

## Reminder settings refinement

Notification Settings now groups defaults under Events and Expirations. The shared reminder sheet applies selected reminders together when saved. Timed events count back from their start. Expirations use the account’s Notify at hour. All-day events use their contextual Notify at time in the stored event time zone. Existing account defaults and item times are preserved.

The local API saves event edits and their reminder choices in one transaction. The existing database trigger refreshes the event’s delivery pointer. This refinement did not require a migration or a change to the deployed Cron job. The revised default message wording is available in the shared source and local API. Live remote notifications still use the deployed Edge payload. Native Android presentation and physical scheduled receipt remain device checks.
