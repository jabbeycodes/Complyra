# iOS and Android apps

The phone apps are the same Vite + React product inside a Capacitor shell. Do not rewrite it in Flutter or React Native.

Staff open the app, sign in with their provider code, and land on the phone screens (Today, MAR, time clock, messages). There is nothing else to learn.

## What is in the repo

| Folder / file | What it is |
|---|---|
| `ios/` | Xcode project. Bundle id `com.complyrer.app`. Plugins come from Swift Package Manager. |
| `android/` | Android Studio project. Application id `com.complyrer.app`. |
| `capacitor.config.ts` | App id, name, and where the screens come from. |
| `src/mobile/native.ts` | `isNativeApp()`, public link origin, opening web links. |
| `src/mobile/nativeShell.ts` | Back button, printing, sign-out after the idle limit when the app is reopened. |
| `src/mobile/nativeFiles.ts` | Downloads and PDFs go to the share sheet (save, print, send). |
| `scripts/native-icons.mjs` | Draws the icons and splash screens from `public/favicon.svg`. |

The website ignores all of this: every native path checks `isNativeApp()` first.

## How the phone app differs from the phone website

- **Files:** a web view cannot download. Exports, PDFs and "Open PCSP" open the system share sheet. Files are written to the app's private cache; each new one replaces the last, and the folder is emptied when the app starts. On iPhone the file is also deleted as soon as the share sheet or print dialog closes.
- **Printing:** the page print buttons (House Card, MAR month, mileage, spending, performance) open the system print dialog through the `PagePrinter` plugin in the native projects.
- **Back button (Android):** closes an open sheet or dialog, then goes back, then leaves the app.
- **Links people share** (consent signing, kiosk) use `https://secure.complyrer.com`, not the app's local address.
- **Automatic logoff:** the agency's idle limit (30 minutes unless an administrator changes it in Settings → Session security) also applies after the app was closed. Reopening it later ends the saved sign-in.
- **Android backups are off**, so the saved sign-in is not copied to Google backups.

## Build

Needs Node 22, Xcode, and Android Studio (its bundled Java works: `JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`).

```sh
npm run mobile:sync     # production build (hosted Supabase from .env) + copy into both projects
npm run mobile:ios      # opens Xcode
npm run mobile:android  # opens Android Studio
```

For a demo build with the fictional Evergreen data instead of the real backend:

```sh
VITE_DEMO_MODE=1 npm run build && npx cap sync
```

Never send a demo build to the stores.

The screens are bundled in the app, so a website deploy does not change the app. Ship a new store build to update it. Pointing the app at the live site (`server.url`) is possible but Apple often rejects a bare website wrapper, so it is not used.

After changing `public/favicon.svg`, run `npm run mobile:icons`.

## Store release (owner steps)

**Apple:** Apple Developer Program membership. In Xcode set the team on the App target, then Product → Archive → Distribute → App Store Connect → TestFlight. App Store Connect needs the privacy policy URL (`https://complyrer.com/privacy`), a support URL, screenshots, and the data-use answers.

**Google:** Play Console account. Android Studio → Build → Generate Signed App Bundle (keep the upload key out of the repo; `*.jks` and `*.keystore` are ignored), upload to an internal testing track, fill in the Data safety form.

## Apple requirements already built

- **Delete my account:** Settings → Your account (phone: avatar → Settings). Signs the person out everywhere, removes their sign-in (Supabase soft delete in the `delete-account` function), ends their memberships and clears their email, username and saved signature. Records they signed stay with the agency under their name. Refused for an agency's only administrator, the platform owner and the shared demo agency.
- **Privacy manifest:** `ios/App/App/PrivacyInfo.xcprivacy` (no tracking; name, email, phone, user ID, device ID, precise location at clock-in, clock-out and house-pin setup, health records, photos and other content, all for app functionality). Answer App Store Connect's privacy questions the same way.
- **Encryption:** `ITSAppUsesNonExemptEncryption` is false (HTTPS only), so uploads skip the export question.
- **iPhone only** for now (`TARGETED_DEVICE_FAMILY = 1`): no iPad review or iPad screenshots.
- Camera and photo prompts are worded in `ios/App/App/Info.plist`.

## Before the first store submission (owner steps)

- **Deploy first:** the `20261204234000_account_deletion.sql` migration and the `delete-account` function must be live before the app build goes to review.
- **Reviewer sign-in:** store builds show no demo button or demo password. Run `npm run seed:app-review` (docs/app-store.md §4a) for an Evergreen reviewer login. Also make one throwaway account in a separate test agency, with a second administrator, so the reviewer can try Delete my account; put its provider code, username and password in the review notes.
- No HIPAA-certified or "compliant" claims in store text.

For the App Store checklist, listing copy and assets, see [docs/app-store.md](./app-store.md).
