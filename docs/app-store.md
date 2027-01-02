# Getting Complyrer onto the Apple App Store

Status: build 1.0 (1) went to TestFlight from this branch in December 2026. The branch now sits on current main (GPS clock-in, dictation and AI shift notes included) for **build 2**; see "Before build 2" in §4. Read this with [docs/mobile.md](./mobile.md), which explains the Capacitor shell.

Complyrer ships to iPhone (iPhone only for now, `TARGETED_DEVICE_FAMILY = 1`) as the **same Vite + React app inside a Capacitor shell**. No rewrite. Apple reviews the native binary, so the work below is about the shell, the store listing, and the handful of Apple rules that a web app does not normally have to think about.

---

## 1. Readiness checklist (biggest gaps first)

| # | Gap | Why Apple cares | Status | Who |
|---|---|---|---|---|
| 1 | **In-app account deletion** | Guideline 5.1.1(v): an app that lets people create an account must let them start deleting it inside the app. The login screen has **Set up an agency**, which creates an account. Before main's 3b62d27, deletion was only "ask your administrator or email privacy@complyrer.com". | **Built on main** (3b62d27): Settings → Your account → Delete my account deletes the account immediately (§2) | Done, and live on the hosted project (migration and function checked Dec 30, 2026) |
| 2 | **Reviewer demo account on the hosted backend** | Guideline 2.1: App Review must be able to sign in. Store builds hide the printed Evergreen demo password (see §5), so the reviewer needs a provider code, username and password in the review notes, pointing at fictional data on the hosted Supabase project. | **Script ready on this branch**: `npm run seed:app-review` makes an `app.reviewer` administrator in Evergreen with a password you choose (§4a) | Josh runs it |
| 3 | **Third-party AI disclosure** | Guideline 5.1.2(i) (Nov 2025): the app must say clearly when personal data goes to a third-party AI and get explicit permission first. PCSP extraction sends documents to Gemini through Google Vertex AI. The switch `ai_processing_enabled` (default off) is set per agency by the Complyrer operator, who confirms the agency's authorization. Before this branch the privacy policy did not name Google or AI processing. | **Drafted on this branch**: the policy now lists Google Cloud (Vertex AI), what is sent (PCSPs, orders and shift-note drafts), when, and that it is off by default. **Still open:** the upload and note-drafting screens do not name Google or ask the staff member, so keep AI off for the reviewer's agency, or add that notice first | Josh confirms the wording and decides on AI for review |
| 4 | **Files and printing inside the app** | Downloads used `<a download>` and printing used a hidden iframe. Neither works in the iOS WebView, so every PDF and CSV export would silently do nothing, which reads as a broken app (2.1). | **Built on main** (`src/mobile/nativeFiles.ts`, `downloadBlob`/`printBlob` route to it in the app). Exports go through `downloadBlob`, so they open the iOS share sheet (Save to Files, Print, Mail, AirDrop). On iPhone the cached copy is deleted once the sheet or print dialog closes. **Known gap on main:** a non-picture file attached to a QA dispute (`QaAuditDetail.tsx`) is still a plain download link | Done apart from that link, verify on device |
| 5 | **Shared demo password on the login screen** | docs/mobile.md: production builds must not show the Evergreen password. | **Fixed on this branch**: the printed demo credentials are hidden in store builds (`showsDemoAccess()`), unchanged on the website. Main already removed the "Explore the interactive demo" button everywhere | Done |
| 6 | **Legal links in the app** | `/privacy`, `/terms`, `/security` are relative and are not in the app bundle, so in the app they bounced back to login. Apple requires a working privacy policy link in the app. | **Built on main** (`src/auth/loginLinks.ts` + `src/mobile/externalLink.ts`): absolute https://secure.complyrer.com links, opened in the in-app browser | Done, confirm the pages are live |
| 7 | **Apple account setup, iOS project and Info.plist** | Camera capture (PhotoEditor) and photo picking need usage strings or the app crashes (5.1.1). | **Built on main**: `ios/` project (`com.complyrer.app`, iOS 15+, iPhone only), camera/photo strings and `ITSAppUsesNonExemptEncryption` in Info.plist, app-level `PrivacyInfo.xcprivacy`. Bundle ID registration and the app record still need the Apple account | Josh, §4 |
| 8 | **Minimum functionality (4.2)** | Apple rejects apps that feel like a website in a frame. Complyrer is a deep workflow app, which helps. Ship the **bundled `dist/` build**, not the live-URL mode, for the first review. | Plan below | Josh |
| 9 | **window.print() screens** | House Card, MAR month, mileage, personal spending, performance call `window.print()`, which WKWebView ignores. | **Built on main**: the `PagePrinter` plugin opens the iOS print dialog | Done, verify on device |
| 10 | **Blob links opened in a new window** | Certificates, binder files and PCSP files opened with `window.open(blobUrl)`, which may do nothing in the app. | **Built on main**: `openBlob` opens the share sheet in the app | Done, verify on device |
| 11 | **Store assets** | Icon, screenshots at Apple's sizes, listing text. The screenshots in `mobile-screenshots*/` are 390 px wide full pages, which Apple won't accept. | Copy drafted (§6); assets listed (§7) | Josh / design |
| 12 | **Production data readiness** | README says no real PHI until Auth, RLS, private storage and audit logging are verified on the hosted project, and the AI path needs a Google BAA. A public app invites real agencies. | Josh's call before launch | Josh |

Nothing here makes a HIPAA or "certified compliant" claim. Keep it that way in the listing too (Apple also rejects unverifiable claims under 2.3.1).

---

## 2. Account deletion: options

**Considered: in-app request, finished by the operator.** Add **Settings → Your account → Delete my account**. It explains what is deleted (login, personal profile) and what the agency must keep by law (signed records, MAR entries), asks for confirmation, then records a deletion request in `audit_events` and notifies the Complyrer operator, who completes it within 30 days. Apple explicitly allows an extra customer-service step for highly regulated industries, as long as the user can start it in the app.

**Simpler: no account creation in the app.** Hide **Set up an agency** in store builds, so accounts only come from an agency administrator's invite or the website. 5.1.1(v) is about apps that support account creation, so this likely removes the requirement. Keep a "Delete my account" link to a web page anyway, because reviewers still look for it.

**Chosen and built on main: self-serve immediate deletion.** Main (3b62d27, "Add the App Store requirements") shipped this. This branch had built the operator-finished request flow independently; it was dropped in the Dec 5 merge of main so there is one deletion path.

---

### How the built version works

See docs/mobile.md, "Apple requirements already built". In short:

- **Person:** Settings → Your account → **Delete my account** explains what is removed and what is kept, and the person types DELETE to confirm. They are signed out everywhere, their sign-in is removed (Supabase soft delete in the `delete-account` function), their memberships end and their email, username and saved signature are cleared. Records they signed stay with the agency under their name.
- **Refused for:** an agency's only administrator (hand the role over first), the platform owner and the shared demo agency.
- **Database and function:** migration `20261204234000_account_deletion.sql` (tested in `supabase/tests/account_deletion.sql`) and `supabase/functions/delete-account`. Both were live on the hosted project when checked on Dec 30, 2026.
- **Privacy policy:** `marketing/privacy/index.html` names the in-app path.

## 3. The X post Josh shared (velozdev, Nov 28, 2026)

It shows how to let an AI agent drive **App Store Connect** through Apple's API instead of clicking through the dashboard: status of apps, App Review feedback, TestFlight builds and testers, sales, uploading screenshots, localization, in-app purchases.

Setup it describes:
1. App Store Connect → **Users and Access → Integrations → App Store Connect API** → generate a key. You get an **Issuer ID**, a **Key ID** and a **.p8 private key** that can be downloaded **once**.
2. Use the **lowest role that does the job** (App Manager is enough for metadata and screenshots; avoid Admin).
3. Give those three to the agent.
4. Treat the key like a password: never post it, keep it out of git (this branch adds `*.p8` to `.gitignore`), revoke it if exposed or unused.

How this fits Complyrer: useful **after** the Apple Developer account and the app record exist, for uploading screenshots, filling listing fields and reading review feedback. Run it from Claude Code on your own Mac so the `.p8` never leaves your machine. Don't paste the key into a chat.

---

## 4. Next steps in your Apple account (only you can do these)

You already have an Apple Developer account, so enrollment is done. What's left uses that account:

1. **Check who the seller is.** In [developer.apple.com/account](https://developer.apple.com/account), Membership details shows the account type. An individual account lists your personal name as the seller on the App Store; an organization account lists the company. Agencies buying compliance software expect the company name, so if it's individual, decide whether to convert before the first submission (Apple support handles the change and it needs a D-U-N-S number).
2. **Register the bundle ID.** Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App, bundle ID `com.complyrer.app` (explicit). No extra capabilities are needed today. Xcode's automatic signing can also create it for you in step 6.
3. **Create the app record.** App Store Connect → Apps → **+ New App**: platform iOS, name `Complyrer`, primary language English (US), bundle ID `com.complyrer.app`, SKU `complyrer-ios`. The name must be free on the App Store; check it here first, because a taken name changes the listing copy in §6.
4. **Optional: an App Store Connect API key** for the AI workflow in §3. Users and Access → Integrations → App Store Connect API → generate a key with the **App Manager** role. Download the `.p8` once, keep it on your Mac (never in git or a chat), and note the Key ID and Issuer ID. Only do this after step 3, since the key has nothing to manage before the app record exists.
5. In the repo, on your Mac:
   ```sh
   npm install                # ios/ is already in the repo; no `cap add ios`
   npm run mobile:sync        # bundled build, the one to submit first
   npm run mobile:ios         # opens Xcode
   ```
6. In Xcode → target **App**:
   - Signing & Capabilities: choose your developer team and turn on automatic signing. Xcode makes the certificate and provisioning profile.
   - Deployment target: iOS 15 (already set; Capacitor 8 minimum).
   - Devices: iPhone only (already set on main), so no iPad screenshots.
   - App icon: already in `Assets.xcassets/AppIcon` (single 1024 × 1024 universal icon from `npm run mobile:icons`). The App Store takes its icon from the build.
   - Version and build: `MARKETING_VERSION` 1.0, `CURRENT_PROJECT_VERSION` 1. Raise the build number for every upload to TestFlight.
7. `ios/App/App/Info.plist` already has the camera, photo library, location, microphone and speech recognition usage texts and `ITSAppUsesNonExemptEncryption` = false (built on main). Nothing to add.
8. Privacy manifest: the app's own `ios/App/App/PrivacyInfo.xcprivacy` is on main (no tracking; UserDefaults `CA92.1` and file timestamp `C617.1` reasons, which cover the Filesystem plugin). Capacitor 8 and the official plugins also ship their own. After archiving, open **Product → Archive → Generate Privacy Report** and confirm nothing is missing.
9. **Product → Archive → Distribute → App Store Connect**, then test through **TestFlight** on a real iPhone before submitting. Internal testers (people on your App Store Connect team) need no Beta App Review.
10. **App Privacy, age rating, review notes and screenshots** in the app record (§6 and §7), then **Add for Review**. That last press is the submission.

### Before build 2

Build 1 was archived on Dec 19, before GPS clock-in and dictation. Build 2 asks for location, the microphone and speech recognition for the first time, so:

1. **App Privacy (Josh, in App Store Connect):** the answers must show all nine types in §6. **Device ID** and **Precise Location** are the two to check; both are linked to the user, not used for tracking, purpose App Functionality.
2. **Privacy policy:** confirm the wording in `marketing/privacy/index.html` and publish it before the build goes to review.
3. **Xcode and build number:** use Xcode 26 or later with the iOS 26 SDK; Apple has refused older uploads since April 28, 2026 ([upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)). Set `CURRENT_PROJECT_VERSION` to 2 (Debug and Release), then `npm run mobile:sync` and archive.
4. **On a real iPhone:** the header covers the status bar and nothing scrolls through it; Export opens the share sheet for Save to Files, Print and cancel; clocking in asks for location once with our wording, and Don't Allow still clocks in; the sign-in screen shows no demo password.
5. **External testers:** the Public Beta group needs Beta App Review again for a new build.

### 4a. The App Review sign-in

Apple's reviewer needs a working login (Guideline 2.1). On a computer with the repo and the hosted project's service role key:

```sh
npm install
SUPABASE_URL=https://<your-project>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service role key> \
APP_REVIEW_PASSWORD='<a new password, 12+ characters>' \
npm run seed:app-review
```

It creates (or resets) `app.reviewer` as an administrator in the fictional **Evergreen Care** agency (provider code `EVERGREEN-MO`) and prints the provider code and username, never the password. If Evergreen isn't on the hosted project yet, run `npm run seed:evergreen` first. Then sign in once on secure.complyrer.com with that login to check it, and put the three values in the review notes (§6). Use a password you don't use anywhere else, and keep it out of the repo.

---

## 5. What this branch changes (on top of main)

- `src/mobile/native.ts`: `showsDemoAccess()`, false inside the store app.
- `src/auth/LoginScreen.tsx`: the printed demo credentials block is hidden in store builds. Everything else on the sign-in screen is main's.
- `src/mobile/nativeFiles.ts`: on iPhone an exported file is deleted from the app cache once the share sheet or print dialog closes. Android keeps it until the next export or app start, because the receiving app may still be reading it.
- `ios/App/App/PrivacyInfo.xcprivacy`: adds User ID and Device ID. `ios/App/App.xcodeproj`: the signing team.
- `.gitignore`: ignores `*.p8` App Store Connect keys.
- `scripts/create-app-review-user.ts` (`npm run seed:app-review`): the App Review sign-in (§4a).
- `scripts/write-marketing-legal.mjs` + `marketing/privacy/index.html`: the privacy policy names Google Cloud (Vertex AI), the device identifier, clock-in location, dictation and the in-app deletion path.
- `store/AppIcon-1024.png`: reference copy of the listing icon for App Store Connect and design work. The icon Apple shows comes from the build's `AppIcon` set.
- `tests/marketing.spec.ts`: stops the no-JavaScript homepage test racing smooth scroll.
- Already on main and not repeated here: account deletion (§2), privacy manifest, iPhone-only target, Info.plist keys, share-sheet file routing, native printing, GPS clock-in and its location wording, absolute legal links.

---

## 6. App Store listing draft

Spelling: the README and films use **Complyrer**; the homepage title uses **ComplyRer**. Pick one before submitting; the copy below uses Complyrer.

- **Name** (30 max): `Complyrer`
- **Subtitle** (30 max): `Care agency compliance`
- **Category**: Business (primary), Productivity (secondary). Avoid Medical, which brings extra review.
- **Age rating**: no objectionable content; answer the questionnaire accordingly.
- **Promotional text** (170 max):
  > Know before the auditor arrives. Programs and HR compliance, scored and audit-ready, for agencies that support people with disabilities.
- **Keywords** (100 max, 91 used):
  `compliance,DSP,audit,MAR,ISP,PCSP,care agency,HR,training,DMH,IDD,eMAR,documentation,survey`
- **Description**:
  > Complyrer is the compliance workspace for agencies that support people with intellectual and developmental disabilities. Go paperless and stay audit-ready.
  >
  > PROGRAMS AND HR, SIDE BY SIDE
  > Track Programs Compliance and HR Compliance as separate departments, each with its own score, rolling up to one Agency Overview.
  >
  > AUDIT ME
  > Run a self-audit any time and see exactly which records are missing, who owns them and what to fix first, before a surveyor finds it.
  >
  > CARE PLANS TO RESPONSIBILITIES
  > Upload a PCSP and turn it into reviewed, trackable tasks. Staff open and sign acknowledgments on their phone, and managers export a single signed sheet.
  >
  > BUILT FOR THE PEOPLE DOING THE WORK
  > Home managers, program managers and DSPs each see what is theirs: medication administration records, shift notes, training, certifications and monthly home checks.
  >
  > Complyrer requires an account created by your agency. Audit scores describe the records in your workspace; they do not certify regulatory compliance.
- **Support URL**: https://complyrer.com (needs a visible contact route)
- **Privacy policy URL**: https://complyrer.com/privacy
- **App Privacy ("nutrition label")**, data linked to the user, none used for tracking. These nine types match `ios/App/App/PrivacyInfo.xcprivacy` one to one; change both together:
  - Contact info: name, email address, phone number
  - Health and fitness: health (records about the people the agency serves: MAR, health tracking)
  - User content: photos or videos (PhotoEditor captures, uploads); other user content (documents, shift notes, signatures)
  - Identifiers: user ID (the account id and the agency username used to sign in)
  - Identifiers: device ID (a per-install id the app generates and sends with logins, logouts and signatures for the 13 CSR 65-3.050 audit trail; not the advertising identifier)
  - Location: precise location (read when a staff member clocks in or out at a GPS-locked house, and when an administrator sets a house pin with "Use my current location"; never in the background)
  - Purpose for all: App Functionality
  - Not collected: contacts, browsing or search history, purchases, usage data, diagnostics (no analytics or crash SDKs), audio (dictation runs on the phone and only the text is used). The server keeps the IP address on the audit trail but does not derive location from it.

### Other App Store Connect fields

- **Marketing URL**: https://complyrer.com
- **Support URL**: https://complyrer.com/#contact goes straight to the contact form. A short support page with an email address would be stronger, because Apple checks that the support link leads to a way to reach you.
- **Copyright**: `2026 [legal name of the seller]`. Use the same name that shows as the seller (§4, step 1).
- **Primary language**: English (U.S.). **SKU**: `complyrer-ios` (only you see it).
- **Price**: Free. Agencies pay you outside the app for their workspace, and there is nothing to buy in the app, so in-app purchase rules don't apply. Keep it that way: no prices, plans or "upgrade" links anywhere inside the store build.
- **Availability**: United States only to start, since the content is built around Missouri DMH rules.
- **Content rights**: answer "No, it doesn't contain, show or access third-party content".
- **Sign-in required**: yes. Add the reviewer login from §4a under App Review Information, plus your own name, phone and email as the review contact.
- **Age rating answers**: None for every violence, sexual content, profanity, horror, alcohol or drug, gambling and contest question. Unrestricted web access: No. Advertising: No. Messaging between users: No (shift notes and comments are records, not chat). **Medical or treatment information**: answer Infrequent. The app shows medication schedules and health records for the people agencies serve. It's record keeping, not medical advice, but Infrequent is the honest answer and may raise the age rating. That's fine for a business app used by adult staff.
- **iPad**: the target is iPhone only, so no 13-inch set is needed.
- **App icon**: the hexagon check mark on paper `#E8DCC8`, 1024 × 1024, square corners, no transparency, already in `Assets.xcassets/AppIcon`. `store/AppIcon-1024.png` is a reference copy.

### Review notes template

> Complyrer is a compliance workspace for care agencies. Accounts are created by an agency administrator. Use this fictional agency:
> Provider code: EVERGREEN-MO · Username: app.reviewer · Password: [the one you set in §4a]
> All data in this agency is fictional. To try exports, open an acknowledgment packet and tap Export acknowledgment sheet; the iOS share sheet opens. Account deletion: Settings → Your account → Delete my account (type DELETE to confirm). Use the separate test agency account for this, not the Evergreen demo, where deletion is refused. Records the person signed stay with their agency, as care-agency record rules require.

---

## 7. Assets needed

| Asset | Spec | Notes |
|---|---|---|
| App icon | 1024 × 1024 PNG, no transparency, no rounded corners | Done: in the build's `AppIcon` set; reference copy `store/AppIcon-1024.png` |
| iPhone screenshots | 6.9" display: 1320 × 2868 portrait, 3 to 10 images | Apple scales these to smaller iPhones |
| Splash screen | Paper `#E8DCC8` background with the lockup | Optional but helps 4.2 |
| App preview video | Optional, 15 to 30 s | Could be cut from the product film |

Suggested screenshot set: Agency Overview with both scores · Audit Me results · MAR day view · PCSP acknowledgment signing · DSP training roster · Export to share sheet. Capture them from the fictional Evergreen workspace at a 440 × 956 viewport with device scale factor 3 (gives 1320 × 2868).
