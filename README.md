![Lapse dashboard and calendar. Everything has a date.](assets/preview/lapse.png)

<p align="center">
  <a href="https://github.com/andrewcastello168/Lapse/releases/download/v1.0.0-preview.1/Lapse-v1.0.0-preview.1.apk"><img src="https://img.shields.io/badge/Download_Android_APK-26785B?style=for-the-badge&amp;logo=android&amp;logoColor=white" alt="Download Lapse for Android"></a>
  <a href="https://github.com/andrewcastello168/Lapse/releases/tag/v1.0.0-preview.1"><img src="https://img.shields.io/badge/Release-v1.0.0--preview.1-181818?style=for-the-badge&amp;logo=github&amp;logoColor=white" alt="Preview release notes"></a>
</p>

# Lapse

Lapse is a mobile app for tracking expiration dates, renewals and events. Check what’s due in the next 30 days, or open the calendar to see what falls on a particular date.

## Try the Android preview

[Download the APK](https://github.com/andrewcastello168/Lapse/releases/download/v1.0.0-preview.1/Lapse-v1.0.0-preview.1.apk) on your Android device, open the file and follow the installation prompts. Allow notifications if you want reminders.

This preview is for testing. Keep a separate record of important deadlines and [report issues on GitHub](https://github.com/andrewcastello168/Lapse/issues).

## A subscription that ends on December 31

Say your Apple Music subscription ends on December 31. Open **Add item**, choose **Subscription** and select **Apple Music**. Set the expiration date, then choose reminders for three days before and one day before. That gives you time to decide whether to renew.

You can write a short message for the notification and keep extra details in your private notes.

<p align="center">
  <img src="assets/preview/catalog.png" alt="Subscription catalog" width="29%">
  &nbsp;
  <img src="assets/preview/reminders.png" alt="Reminders set for three days and one day before expiration" width="29%">
  &nbsp;
  <img src="assets/preview/calendar.png" alt="Calendar showing Apple Music on December 31" width="29%">
</p>

## How it works

The mobile app uses Expo Router and React Native. The NestJS API connects to PostgreSQL through Knex and returns catalog image URLs from Supabase Storage.

```mermaid
flowchart TD
    M["Lapse mobile app"] -->|Requests| A["NestJS API"]
    A -->|Knex| D[("PostgreSQL")]
    M -->|Catalog images| S["Supabase Storage"]
```

- [Mobile client](lapse-mobile/) and [backend](lapse-api/) use TypeScript and pnpm.

## Local development

<details>
<summary>Set up the API and mobile app</summary>

Install compatible Node.js and pnpm versions according to the repository's package manifests. Obtain access to the development Supabase project. Review existing environment examples and package scripts before starting.

### Backend
```bash
cd lapse-api
pnpm install
pnpm run db:inspect
```

Check the migration status and confirm you are connected to the development database before continuing.

```bash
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

### Reminder delivery and account recovery

Set backend `SUPABASE_URL` for image delivery and configure SMTP plus `PASSWORD_RESET_URL` for password-reset email. Hosted push is primary after device registration and local-queue handoff. Native local fallback keeps up to 60 future reminders on devices that have not completed handoff. Either delivery method requires notification permission and a compatible native build.

</details>

Designed and developed by [Andrew Castello Purba](https://github.com/andrewcastello168).
