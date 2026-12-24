# Demo login and operator login

## The problem this fixes

The website's sign-in screen shows a public demo login: provider code `EVERGREEN-MO`, a demo username and the demo password. Anyone can use it, and that's the point.

Until this change, the hosted **operator** login (`COMPLYRER-MO` / `platform.owner`) had the **same password**. Two scripts set it that way: `scripts/seed-evergreen.ts` gave every seeded account the demo password, the operator included, and `scripts/repair-platform-owner.ts` reset the operator to it. The README listed it too. The operator account has platform-wide access, so anyone who read the login screen could try it.

## How it works now

| Login | Who uses it | Password | Kept safe by |
|---|---|---|---|
| Evergreen demo (`EVERGREEN-MO`, fictional staff) | Anyone on the website | The public demo password | Fictional data only, reset every night |
| Operator (`COMPLYRER-MO` / `platform.owner`) | Complyrer team only | A private password of 16+ characters, kept in a password manager | Never printed, never in the repo, can't contain the demo password |
| App Review (`EVERGREEN-MO` / `app.reviewer`, from PR #347) | Apple's reviewer | Its own private password | Lives in the fictional Evergreen agency |

What changed in code:
- **`scripts/seed-evergreen.ts`** gives the demo password only to fictional Evergreen staff. If the operator already exists, its password is left alone. If it doesn't exist yet, it gets a random password that nobody knows and that is never printed.
- **`scripts/repair-platform-owner.ts`** (`npm run seed:repair-operator`) reads the new password from `PLATFORM_OWNER_PASSWORD` and refuses one that is under 16 characters or contains the demo password. If you also set `SUPABASE_ANON_KEY`, it checks that the new password signs in and then signs the operator out everywhere, which ends any session opened with the old password.
- **`.github/workflows/reset-demo.yml`** re-runs the Evergreen seed every night at 2 AM Central. That puts back the seeded records, the house roster, deactivated demo staff and every demo password, so a visitor who changes the demo password can't lock everyone out for long. It skips quietly until you add its secrets.
- The **local, in-browser workspace** is unchanged. It runs entirely in the browser with fictional data, so its operator still uses the demo password for local testing.
- **`src/data/operatorLogin.ts`** holds the two rules, and its tests check that the operator never gets the demo password from the seed.

## Options for the demo

1. **Recommended: shared demo login plus a nightly reset (built).** Visitors can still click around and change things, just like a real admin, and everything goes back overnight. The reset restores what the seed knows about. Records that visitors add, like a new person or an uploaded file, can stay until someone deletes them.
2. **Simplest: shared demo login, no reset.** Nothing to set up, but a visitor can change the demo password and lock everyone else out until you notice.
3. **Strongest: a read-only demo role.** A new role that can view everything in Evergreen but can't save anything, change passwords or manage staff. This needs a migration plus permission checks across the app. It isn't built; say if you want it.

## App Review login

Keep Apple's reviewer on its own `app.reviewer` login with a private password (PR #347, `npm run seed:app-review`), not on the public demo login. The public demo admin can edit Evergreen, so in theory a visitor could deactivate `app.reviewer` during a review. After PR #347 merges, add `npm run seed:app-review` to the nightly reset, with an `APP_REVIEW_PASSWORD` secret on the `demo-reset` environment, so the reviewer login is restored every night too.

## Your steps on the live site (only you can do these)

1. **Pick a new operator password** in your password manager: 16+ characters, used nowhere else.
2. **Set it.** On your own computer, with this branch merged or checked out:
   ```sh
   SUPABASE_URL='https://<your-project>.supabase.co' \
   SUPABASE_SERVICE_ROLE_KEY='<service role key>' \
   SUPABASE_ANON_KEY='<anon key>' \
   PLATFORM_OWNER_PASSWORD='<the new password>' \
   npm run seed:repair-operator
   ```
   Or, in the Supabase dashboard: Authentication → Users → `platform.owner@complyrer.com` → change the password. The dashboard route doesn't sign out old sessions.
3. **Sign in** on secure.complyrer.com as `COMPLYRER-MO` / `platform.owner` with the new password to check it.
4. **Look back.** The old password was public. In Supabase, check the operator's sign-in history: Authentication → Users shows the last sign-in, and the app's signature audit log records each login with a device ID. Make sure each one was you.
5. **Turn on the nightly reset:** repo Settings → Environments → New environment `demo-reset`, restrict it to the `main` branch, add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, then run Actions → "Reset demo data" once by hand.

Old access tokens keep working for up to an hour after the sign-out (Supabase's token lifetime). The old password stays in this repo's git history, which is why it has to be changed, not just removed from the code.
