# Getting Complyrer onto the Apple App Store

Status as of Dec 4, 2026. Read this with [docs/mobile.md](./mobile.md), which explains the Capacitor shell.

Complyrer ships to iPhone and iPad as the **same Vite + React app inside a Capacitor shell**. No rewrite. Apple reviews the native binary, so the work below is about the shell, the store listing, and the handful of Apple rules that a web app does not normally have to think about.

---

## 1. Readiness checklist (biggest gaps first)

| # | Gap | Why Apple cares | Status | Who |
|---|---|---|---|---|
| 1 | **In-app account deletion** | Guideline 5.1.1(v): an app that lets people create an account must let them start deleting it inside the app. The login screen has **Set up an agency**, which creates an account. Before this branch, deletion was only "ask your administrator or email privacy@complyrer.com". | **Built on this branch**: Settings → Your account → Delete my account, finished by the operator within 30 days (§2) | Done; operator removes the account by hand |
| 2 | **Reviewer demo account on the hosted backend** | Guideline 2.1: App Review must be able to sign in. Store builds hide the Evergreen demo button (see §5), so the reviewer needs a provider code, username and password in the review notes, pointing at fictional data on the hosted Supabase project. | **Script ready on this branch**: `npm run seed:app-review` makes an `app.reviewer` administrator in Evergreen with a password you choose (§4a) | Josh runs it |
| 3 | **Third-party AI disclosure** | Guideline 5.1.2(i) (Nov 2025): the app must say clearly when personal data goes to a third-party AI and get explicit permission first. PCSP extraction sends documents to Gemini through Google Vertex AI. The agency-level switch `ai_processing_enabled` (default off) is the permission; before this branch the privacy policy did not name Google or AI processing. | **Drafted on this branch**: the policy now lists Google Cloud (Vertex AI), what is sent, when, and that it is off by default | Josh confirms the wording |
| 4 | **Files and printing inside the app** | Downloads used `<a download>` and printing used a hidden iframe. Neither works in the iOS WebView, so every PDF and CSV export would silently do nothing, which reads as a broken app (2.1). | **Fixed on this branch**: exports open the iOS share sheet (Save to Files, Print, Mail, AirDrop) | Done, verify on device |
| 5 | **Shared demo password on the login screen** | docs/mobile.md: production builds must not show the Evergreen password. | **Fixed on this branch**: hidden in store builds, unchanged on the website | Done |
| 6 | **Legal links in the app** | `/privacy`, `/terms`, `/security` are relative and are not in the app bundle, so in the app they bounced back to login. Apple requires a working privacy policy link in the app. | **Fixed on this branch**: absolute https://complyrer.com links in store builds | Done, confirm the pages are live |
| 7 | **Apple account setup, iOS project and Info.plist** | `ios/` does not exist yet. Camera capture (PhotoEditor) and photo picking need usage strings or the app crashes (5.1.1). Developer account exists; bundle ID and app record still to create. | Account done; rest needs a Mac | Josh, §4 |
| 8 | **Minimum functionality (4.2)** | Apple rejects apps that feel like a website in a frame. Complyrer is a deep workflow app, which helps. Ship the **bundled `dist/` build**, not the live-URL mode, for the first review. | Plan below | Josh |
| 9 | **window.print() screens** | House Card, MAR month, mileage, personal spending, performance call `window.print()`. WKWebView may ignore it. | Check on a device; if it fails, switch them to a PDF + share sheet | Later |
| 10 | **Blob links opened in a new window** | Certificates, binder files, PCSP files use `window.open(blobUrl)` / `target="_blank"`. These may not open in the app. | Check on a device; same fix as #4 if needed | Later |
| 11 | **Store assets** | Icon, screenshots at Apple's sizes, listing text. The screenshots in `mobile-screenshots*/` are 390 px wide full pages, which Apple won't accept. | Copy drafted (§6); assets listed (§7) | Josh / design |
| 12 | **Production data readiness** | README says no real PHI until Auth, RLS, private storage and audit logging are verified on the hosted project, and the AI path needs a Google BAA. A public app invites real agencies. | Josh's call before launch | Josh |

Nothing here makes a HIPAA or "certified compliant" claim. Keep it that way in the listing too (Apple also rejects unverifiable claims under 2.3.1).

---

## 2. Account deletion: options

**Chosen and built: in-app request, finished by the operator.** Add **Settings → Your account → Delete my account**. It explains what is deleted (login, personal profile) and what the agency must keep by law (signed records, MAR entries), asks for confirmation, then records a deletion request in `audit_events` and notifies the Complyrer operator, who completes it within 30 days. Apple explicitly allows an extra customer-service step for highly regulated industries, as long as the user can start it in the app.

**Simpler: no account creation in the app.** Hide **Set up an agency** in store builds, so accounts only come from an agency administrator's invite or the website. 5.1.1(v) is about apps that support account creation, so this likely removes the requirement. Keep a "Delete my account" link to a web page anyway, because reviewers still look for it.

**Advanced: self-serve immediate deletion** for DSP-level accounts, with agency records re-attributed to an archived staff record. Most work, most risk to audit trails.

---

### How the built version works

- **Person:** Settings → Your account → **Delete my account** opens a dialog that says what is deleted (login, personal profile, saved signature) and what the agency keeps (signed acknowledgments, medication records, shift notes, audit history). They tick a box to confirm, can add an optional reason, and send. The row then shows the request date and the date it will be finished by. Asking twice returns the same open request.
- **Agency:** the request is written to the agency's activity log (`account.deletion_requested`).
- **Operator:** the Platform home page shows **Account deletion requests** with each person's agency, email and due date. Removing the account is still a manual step: the profile is linked from audit and care records that must stay, so deleting the Supabase user outright will fail or take records with it. For now, remove the person's memberships, block their sign-in in Supabase Authentication, and replace the name and email on their profile with a placeholder. Then press **Mark deleted**, which writes `account.deletion_completed` to the agency's log. Automating this is a good follow-up before the request volume grows.
- **Database:** `account_deletion_requests` with row-level security (each person sees only their own; the operator sees all; nobody writes it directly) and four functions: `my_account_deletion_request`, `request_account_deletion`, `list_account_deletion_requests`, `complete_account_deletion_request`. Migration `20261204190000_account_deletion_requests.sql`, tested in `supabase/tests/account_deletion_requests.sql`.
- **Privacy policy:** `marketing/privacy/index.html` now names the in-app path and the 30-day promise.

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
   npm install
   npx cap add ios
   npm run mobile:sync        # bundled build, the one to submit first
   npm run mobile:ios         # opens Xcode
   ```
6. In Xcode → target **App**:
   - Signing & Capabilities: choose your developer team and turn on automatic signing. Xcode makes the certificate and provisioning profile.
   - Deployment target: iOS 15 or later (Capacitor 8 minimum).
   - Devices: iPhone and iPad (the UI is responsive). Choose iPhone only if you don't want to make iPad screenshots.
   - App icon: drop the 1024 × 1024 PNG into `Assets.xcassets/AppIcon`.
7. Add to `ios/App/App/Info.plist`:
   ```xml
   <key>NSCameraUsageDescription</key>
   <string>Complyrer uses the camera to photograph documents and profile pictures you choose to add to a record.</string>
   <key>NSPhotoLibraryUsageDescription</key>
   <string>Complyrer opens your photo library so you can attach a picture you choose to a record.</string>
   <key>ITSAppUsesNonExemptEncryption</key>
   <false/>
   ```
   The last key answers the export-compliance question (the app only uses standard HTTPS).
8. Privacy manifest: Capacitor 8 and the official Filesystem and Share plugins ship their own. After archiving, open **Product → Archive → Generate Privacy Report** and confirm nothing is missing.
9. **Product → Archive → Distribute → App Store Connect**, then test through **TestFlight** on a real iPhone before submitting. Internal testers (people on your App Store Connect team) need no Beta App Review.
10. **App Privacy, age rating, review notes and screenshots** in the app record (§6 and §7), then **Add for Review**. That last press is the submission.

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

## 5. What this branch changes

- `src/mobile/native.ts`: `publicSiteUrl()` and `showsDemoAccess()` helpers.
- `src/mobile/nativeFiles.ts` + `src/data/openFile.ts`: in the store app, every download and print goes to the iOS share sheet. The website is unchanged.
- Four screens that bypassed the shared helper (audit register CSV, Employee Hub exports, acknowledgment sheet PDF, QA audit PDF) now use it.
- `src/auth/LoginScreen.tsx`: demo button and demo password hidden in store builds; legal links absolute there.
- `package.json`: adds `@capacitor/filesystem` and `@capacitor/share` (8.x, matching core).
- `.gitignore`: ignores `*.p8` App Store Connect keys.
- `scripts/create-app-review-user.ts` (`npm run seed:app-review`): the App Review sign-in (§4a).
- `scripts/write-marketing-legal.mjs` + `marketing/privacy/index.html`: the privacy policy names Google Cloud (Vertex AI) for AI document reading and the in-app deletion path.
- Account deletion (§2): `src/data/accountDeletion.ts`, the four API methods in `localApi.ts` and `hostedApi.ts`, `src/features/settings/AccountDeletion.tsx`, `src/features/operator/DeletionRequests.tsx`, the migration and its database test.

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
- **App Privacy ("nutrition label")**, data linked to the user, none used for tracking:
  - Contact info: name, email address, phone number
  - Health and fitness: health records about the people the agency serves (MAR, health tracking)
  - User content: photos, documents, signatures
  - Identifiers: user ID
  - Purpose for all: App Functionality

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
- **iPad**: Capacitor builds run on iPad by default. Keep iPad on and upload the 13-inch set, or switch the target to iPhone only in Xcode (§4, step 6) and skip that set.
- **App icon**: `store/AppIcon-1024.png` is the hexagon check mark on paper `#E8DCC8`, 1024 × 1024, square corners, no transparency. Drop it into `Assets.xcassets/AppIcon` in Xcode.

### Review notes template

> Complyrer is a compliance workspace for care agencies. Accounts are created by an agency administrator. Use this fictional agency:
> Provider code: EVERGREEN-MO · Username: app.reviewer · Password: [the one you set in §4a]
> All data in this agency is fictional. To try exports, open an acknowledgment packet and tap Export acknowledgment sheet; the iOS share sheet opens. Account deletion: Settings → Your account → Delete my account. Because Complyrer holds records that care agencies must keep by law, the request goes to our team, who complete it within 30 days.

---

## 7. Assets needed

| Asset | Spec | Notes |
|---|---|---|
| App icon | 1024 × 1024 PNG, no transparency, no rounded corners | Done: `store/AppIcon-1024.png`, hexagon check mark on paper `#E8DCC8` |
| iPhone screenshots | 6.9" display: 1320 × 2868 portrait, 3 to 10 images | Apple scales these to smaller iPhones |
| iPad screenshots | 13" display: 2064 × 2752 portrait | Only if the app supports iPad |
| Splash screen | Paper `#E8DCC8` background with the lockup | Optional but helps 4.2 |
| App preview video | Optional, 15 to 30 s | Could be cut from the product film |

Suggested screenshot set: Agency Overview with both scores · Audit Me results · MAR day view · PCSP acknowledgment signing · DSP training roster · Export to share sheet. Capture them from the fictional Evergreen workspace at a 440 × 956 viewport with device scale factor 3 (gives 1320 × 2868).
