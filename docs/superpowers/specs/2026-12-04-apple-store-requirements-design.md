# Apple App Store requirements (approved 2026-12-04)

Founder: "lets go for it" on the proposal below.

## Why

The iOS app (PR 349) must pass App Store review. The app lets people create an account ("Set up an agency"), so Apple requires in-app account deletion (guideline 5.1.1(v)), a privacy manifest, and clear export-compliance and device answers.

## What gets built

1. **Delete my account** (phone Account menu and desktop "Your account").
   - A screen explains what happens; the person types DELETE to confirm.
   - At once: signed out everywhere, sign-in removed (Supabase soft delete: the auth row stays so signed records keep their author, email is scrubbed, sign-in blocked), agency memberships end, active staff assignments end, contact email and username cleared, saved signature and initials images deleted, profile marked inactive and deleted.
   - Agency administrators get a notification; each agency gets an audit row.
   - Kept: records already signed (MAR entries, notes, timecards, signatures on documents) under the person's name, for Medicaid/DMH retention. The screen says so.
   - Refused: an agency's only administrator (hand the role over first), the platform owner account, and the shared demo agency (EVERGREEN-MO).
2. **Privacy manifest** `ios/App/App/PrivacyInfo.xcprivacy`: no tracking, the data types collected (name, email, phone, user content, photos) linked to the user for app functionality, and the required-reason API for UserDefaults (app-only storage).
3. **Info.plist** `ITSAppUsesNonExemptEncryption` = false (HTTPS only).
4. **iPhone-only** for now (`TARGETED_DEVICE_FAMILY = 1`), so review and screenshots are iPhone only.
5. **Reviewer sign-in:** "Explore the interactive demo" already opens the hosted fictional agency. The owner makes one throwaway reviewer account (outside the demo agency) so reviewers can try deletion.

## Approaches considered

- Hard delete of the auth user: rejected, it cascades through profiles and would erase or orphan signed records.
- A request reviewed by an administrator: rejected, Apple wants deletion without extra steps; the regulated-records exception covers what is kept.
- Soft delete from a server function (chosen): only the service role can remove a sign-in.

## Builder's calls

- Server function `delete-account` (handler.ts + index.ts, like create-agency) calls the database function `prepare_account_deletion()` as the person, then deletes signature files and soft-deletes the auth user.
- `prepare_account_deletion()` is safe to run twice, so a failed second step can be retried.
- The demo agency is recognised by its provider code.

## Build notes

- The profile keeps its home agency: HR rows (punches, shifts, certificates) reference profiles (id, home_agency_id), so clearing it would block deletion. Memberships ending and `active = false` already cut access.
- The server function also sweeps the person's signature folder, so a retry after a storage failure still removes the images.
- An access token issued before deletion stays valid until it expires (up to an hour) but reaches no agency data: the memberships are gone.
