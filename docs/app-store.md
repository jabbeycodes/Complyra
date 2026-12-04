# Getting Complyrer onto the Apple App Store

Status as of Dec 4, 2026. Read this with [docs/mobile.md](./mobile.md), which explains the Capacitor shell.

Complyrer ships to iPhone and iPad as the **same Vite + React app inside a Capacitor shell**. No rewrite. Apple reviews the native binary, so the work below is about the shell, the store listing, and the handful of Apple rules that a web app does not normally have to think about.

---

## 1. Readiness checklist (biggest gaps first)

| # | Gap | Why Apple cares | Status | Who |
|---|---|---|---|---|
| 1 | **In-app account deletion** | Guideline 5.1.1(v): an app that lets people create an account must let them start deleting it inside the app. The login screen has **Set up an agency**, which creates an account. Today deletion is only "ask your administrator or email privacy@complyrer.com". | Not done. Decision needed, see §2 | Josh decides, then code |
| 2 | **Reviewer demo account on the hosted backend** | Guideline 2.1: App Review must be able to sign in. Store builds hide the Evergreen demo button (see §5), so the reviewer needs a provider code, username and password in the review notes, pointing at fictional data on the hosted Supabase project. | Not done | Josh |
| 3 | **Third-party AI disclosure** | Guideline 5.1.2(i) (Nov 2025): the app must say clearly when personal data goes to a third-party AI and get explicit permission first. PCSP extraction sends documents to Gemini through Google Vertex AI. The agency-level switch `ai_processing_enabled` (default off) is the permission; the privacy policy does not yet name Google or AI processing. | Policy text missing | Josh (legal wording) |
| 4 | **Files and printing inside the app** | Downloads used `<a download>` and printing used a hidden iframe. Neither works in the iOS WebView, so every PDF and CSV export would silently do nothing, which reads as a broken app (2.1). | **Fixed on this branch**: exports open the iOS share sheet (Save to Files, Print, Mail, AirDrop) | Done, verify on device |
| 5 | **Shared demo password on the login screen** | docs/mobile.md: production builds must not show the Evergreen password. | **Fixed on this branch**: hidden in store builds, unchanged on the website | Done |
| 6 | **Legal links in the app** | `/privacy`, `/terms`, `/security` are relative and are not in the app bundle, so in the app they bounced back to login. Apple requires a working privacy policy link in the app. | **Fixed on this branch**: absolute https://complyrer.com links in store builds | Done, confirm the pages are live |
| 7 | **iOS project and Info.plist** | `ios/` does not exist yet. Camera capture (PhotoEditor) and photo picking need usage strings or the app crashes (5.1.1). | Not done, needs a Mac | Josh, §4 |
| 8 | **Minimum functionality (4.2)** | Apple rejects apps that feel like a website in a frame. Complyrer is a deep workflow app, which helps. Ship the **bundled `dist/` build**, not the live-URL mode, for the first review. | Plan below | Josh |
| 9 | **window.print() screens** | House Card, MAR month, mileage, personal spending, performance call `window.print()`. WKWebView may ignore it. | Check on a device; if it fails, switch them to a PDF + share sheet | Later |
| 10 | **Blob links opened in a new window** | Certificates, binder files, PCSP files use `window.open(blobUrl)` / `target="_blank"`. These may not open in the app. | Check on a device; same fix as #4 if needed | Later |
| 11 | **Store assets** | Icon, screenshots at Apple's sizes, listing text. The screenshots in `mobile-screenshots*/` are 390 px wide full pages, which Apple won't accept. | Copy drafted (§6); assets listed (§7) | Josh / design |
| 12 | **Production data readiness** | README says no real PHI until Auth, RLS, private storage and audit logging are verified on the hosted project, and the AI path needs a Google BAA. A public app invites real agencies. | Josh's call before launch | Josh |

Nothing here makes a HIPAA or "certified compliant" claim. Keep it that way in the listing too (Apple also rejects unverifiable claims under 2.3.1).

---

## 2. Account deletion: options

**Recommended: in-app request, finished by the operator.** Add **Settings → Your account → Delete my account**. It explains what is deleted (login, personal profile) and what the agency must keep by law (signed records, MAR entries), asks for confirmation, then records a deletion request in `audit_events` and notifies the Complyrer operator, who completes it within 30 days. Apple explicitly allows an extra customer-service step for highly regulated industries, as long as the user can start it in the app.

**Simpler: no account creation in the app.** Hide **Set up an agency** in store builds, so accounts only come from an agency administrator's invite or the website. 5.1.1(v) is about apps that support account creation, so this likely removes the requirement. Keep a "Delete my account" link to a web page anyway, because reviewers still look for it.

**Advanced: self-serve immediate deletion** for DSP-level accounts, with agency records re-attributed to an archived staff record. Most work, most risk to audit trails.

---

## 3. The X post Josh shared (velozdev, Nov 28, 2026)

It shows how to let an AI agent drive **App Store Connect** through Apple's API instead of clicking through the dashboard: status of apps, App Review feedback, TestFlight builds and testers, sales, uploading screenshots, localization, in-app purchases.

Setup it describes:
1. App Store Connect → **Users and Access → Integrations → App Store Connect API** → generate a key. You get an **Issuer ID**, a **Key ID** and a **.p8 private key** that can be downloaded **once**.
2. Use the **lowest role that does the job** (App Manager is enough for metadata and screenshots; avoid Admin).
3. Give those three to the agent.
4. Treat the key like a password: never post it, keep it out of git (this branch adds `*.p8` to `.gitignore`), revoke it if exposed or unused.

How this fits Complyrer: useful **after** the Apple Developer account and the app record exist, for uploading screenshots, filling listing fields and reading review feedback. Run it from Claude Code on your own Mac so the `.p8` never leaves your machine. Don't paste the key into a chat.

---

## 4. On your Mac (only you can do these)

1. **Apple Developer Program** membership. Enroll as an organization (needs a D-U-N-S number) so the seller name reads as the company, not your personal name.
2. App Store Connect → **New App**: name, bundle ID `com.complyrer.app`, SKU, primary language English (US).
3. In the repo:
   ```sh
   npm install
   npx cap add ios
   npm run mobile:sync        # bundled build, the one to submit first
   npm run mobile:ios         # opens Xcode
   ```
4. In Xcode → target **App**:
   - Signing & Capabilities: your team, automatic signing.
   - Deployment target: iOS 15 or later (Capacitor 8 minimum).
   - Devices: iPhone and iPad (the UI is responsive). Choose iPhone only if you don't want to make iPad screenshots.
   - App icon: drop the 1024 × 1024 PNG into `Assets.xcassets/AppIcon`.
5. Add to `ios/App/App/Info.plist`:
   ```xml
   <key>NSCameraUsageDescription</key>
   <string>Complyrer uses the camera to photograph documents and profile pictures you choose to add to a record.</string>
   <key>NSPhotoLibraryUsageDescription</key>
   <string>Complyrer opens your photo library so you can attach a picture you choose to a record.</string>
   <key>ITSAppUsesNonExemptEncryption</key>
   <false/>
   ```
   The last key answers the export-compliance question (the app only uses standard HTTPS).
6. Privacy manifest: Capacitor 8 and the official Filesystem and Share plugins ship their own. After archiving, open **Product → Archive → Generate Privacy Report** and confirm nothing is missing.
7. **Product → Archive → Distribute → App Store Connect**, then test through **TestFlight** on a real iPhone before submitting.

---

## 5. What this branch changes

- `src/mobile/native.ts`: `publicSiteUrl()` and `showsDemoAccess()` helpers.
- `src/mobile/nativeFiles.ts` + `src/data/openFile.ts`: in the store app, every download and print goes to the iOS share sheet. The website is unchanged.
- Four screens that bypassed the shared helper (audit register CSV, Employee Hub exports, acknowledgment sheet PDF, QA audit PDF) now use it.
- `src/auth/LoginScreen.tsx`: demo button and demo password hidden in store builds; legal links absolute there.
- `package.json`: adds `@capacitor/filesystem` and `@capacitor/share` (8.x, matching core).
- `.gitignore`: ignores `*.p8` App Store Connect keys.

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

### Review notes template

> Complyrer is a compliance workspace for care agencies. Accounts are created by an agency administrator. Use this fictional agency:
> Provider code: [CODE] · Username: [USERNAME] · Password: [PASSWORD]
> All data in this agency is fictional. To try exports, open an acknowledgment packet and tap Export acknowledgment sheet; the iOS share sheet opens. Account deletion: [path, once §2 is built].

---

## 7. Assets needed

| Asset | Spec | Notes |
|---|---|---|
| App icon | 1024 × 1024 PNG, no transparency, no rounded corners | Hexagon check mark on moss `#3F5C3B` |
| iPhone screenshots | 6.9" display: 1320 × 2868 portrait, 3 to 10 images | Apple scales these to smaller iPhones |
| iPad screenshots | 13" display: 2064 × 2752 portrait | Only if the app supports iPad |
| Splash screen | Paper `#E8DCC8` background with the lockup | Optional but helps 4.2 |
| App preview video | Optional, 15 to 30 s | Could be cut from the product film |

Suggested screenshot set: Agency Overview with both scores · Audit Me results · MAR day view · PCSP acknowledgment signing · DSP training roster · Export to share sheet. Capture them from the fictional Evergreen workspace at a 440 × 956 viewport with device scale factor 3 (gives 1320 × 2868).
