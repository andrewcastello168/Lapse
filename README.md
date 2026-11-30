# Lapse

Personal Expiration & Renewal Manager — keep track of subscriptions, documents, memberships, vehicle taxes and other important dates in one place.

## Product scope
Lapse is designed to support one-time, recurring and no-expiration items, automatic schedule rolling, manual renewal confirmation, category and master-item catalogs, custom items, a dashboard with date filters, calendar and reminders. See the requirements for target behavior; this list is not a claim that every feature is implemented.

## Stack
- Mobile: Expo, React Native, TypeScript, Expo Router.
- API: NestJS, TypeScript, JWT.
- Database: PostgreSQL on Supabase, Knex.
- Storage: Supabase Storage (`lapse-bucket`).
- Package manager: pnpm.

## Structure
```text
Lapse/
├── AGENTS.md
├── README.md
├── docs/
│   ├── REQUIREMENTS.md
│   └── design/mobile-mockup.png
├── lapse-api/
└── lapse-mobile/
```

## Local development
Install compatible Node.js and pnpm versions according to the repository's package manifests. Obtain access to the development Supabase project. Review existing environment examples and package scripts before starting.

### Backend
```bash
cd lapse-api
pnpm install
pnpm run db:inspect
pnpm run db:migrate
pnpm run start:dev
```
The API scripts are defined in lapse-api/package.json. Configure database connection, JWT secrets and storage URL using the actual environment variables in the code. Do not commit credentials. Inspect migration status before applying migrations; reconcile existing manual SQL changes first.

### Mobile
```bash
cd lapse-mobile
pnpm install
pnpm exec expo start
```
From `lapse-mobile`, use `pnpm start` or `pnpm start:dev` for the development client. Lapse reads the Metro LAN hostname and connects to NestJS on port 3000. Devices and computers must be able to reach each other. On web use `pnpm start:dev --web`. Android emulators use `10.0.2.2` when Metro uses loopback. The development console prints the selected endpoint.

Use `pnpm start:dev --api=http://HOST:3000` for an explicit API override. Expo's `--tunnel` reaches Metro only, so supply a separate reachable API with `pnpm start:dev --tunnel --api=https://YOUR_API`. Development reports an unavailable endpoint if it cannot resolve Metro and has no override.

Set `EXPO_PUBLIC_PRODUCTION_API_URL` to the stable deployed NestJS origin for `pnpm start:prod`, web releases, and EAS production builds. Set it in the EAS production environment when building remotely. Production bundles ignore development overrides and the old `EXPO_PUBLIC_API_URL`. The existing `EXPO_PUBLIC_SUPABASE_URL` continues to configure reminders. Use `pnpm start:dev --clear` for Metro cache troubleshooting.

### Images
App branding belongs in `lapse-mobile/assets/images/`. The bucket stores category and master-item images; database records hold `image_path`, API responses expose `image_url`. UI mockups belong under `docs/design/`, not runtime assets.

For public catalog images, the API uses each Storage object's update timestamp to version its URL. A replacement at the same path gets a new URL on the next fresh catalog read, while unchanged artwork can still be served from the app cache.

Category lists share API ordering, with Others last and the remaining categories in catalog ID order. Home, Items, and the category list get both item types with one `/categories?includeEvents=true` request. Creation and editing use the appropriate item-type catalog.

## Documentation
- [Agent guidelines](AGENTS.md)
- [Product requirements](docs/REQUIREMENTS.md)
- [JARVIS OAuth2 API, CRUD contract, and local verification](docs/JARVIS_INTEGRATION.md)
- [Mobile design reference](docs/design/mobile-mockup.png)

Actual environment names, scripts, ports, migration state and implemented endpoints must be verified against source code; they were not available when this document was drafted.

## Implementation and verification

See [implementation checklist](docs/IMPLEMENTATION.md) and [API/runtime guide](docs/API.md). The live Supabase schema was inspected and reconciled with an additive Knex migration. Preserve existing IDs and the NEVER value.

Set backend `SUPABASE_URL` for image delivery and configure SMTP plus `PASSWORD_RESET_URL` for password-reset email. Hosted push is primary after device registration and local-queue handoff. Native local fallback keeps up to 60 future reminders on devices that have not completed handoff. Either delivery method requires notification permission and a compatible native build.
