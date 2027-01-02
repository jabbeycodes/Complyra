# Demo login and operator login

| Login | Who uses it | Password on the hosted site |
|---|---|---|
| Evergreen demo (`EVERGREEN-MO`, fictional staff) | Anyone | The public demo password |
| Operator (`COMPLYRER-MO` / `platform.owner`) | Complyrer team only | A private password, kept in a password manager |

The operator can see every agency, so it must never share the public demo password. It used to: the seed and repair scripts both set it that way, and the README listed it.

## What the scripts do

- **`npm run seed:evergreen`** gives the demo password to fictional Evergreen staff only. It never sets the operator's password. An existing operator keeps the one it has. On a new project, Supabase Auth gives the operator a random password that nobody sees, so the operator can't sign in until you run the repair script.
- **`npm run seed:repair-operator`** sets the operator's password from `PLATFORM_OWNER_PASSWORD`. It stops before contacting Supabase if the value is missing, shorter than 16 characters, starts or ends with a space, or contains the demo password. It never prints the password.
- The **local, in-browser workspace** is unchanged: its operator still uses the demo password, and its data never leaves the browser.

The rules are in `src/data/operatorLogin.ts`. `scripts/operator-password.test.ts` runs both scripts and checks what they send and print.

## Set the hosted operator password

Merging code does not change the live password. The account owner does this once, and again whenever the password needs changing:

1. Create a new password of 16 or more characters in your password manager. Use it nowhere else.
2. On your own computer, from an up-to-date `main` after `npm ci`, run these lines one at a time. The three `read` lines wait for you to paste a value and show nothing, which keeps the values out of your shell history.

   ```sh
   export SUPABASE_URL='https://<your-project>.supabase.co'
   read -rs PLATFORM_OWNER_PASSWORD
   read -rs SUPABASE_SERVICE_ROLE_KEY
   read -rs SUPABASE_ANON_KEY
   export PLATFORM_OWNER_PASSWORD SUPABASE_SERVICE_ROLE_KEY SUPABASE_ANON_KEY
   npm run seed:repair-operator
   unset PLATFORM_OWNER_PASSWORD SUPABASE_SERVICE_ROLE_KEY SUPABASE_ANON_KEY
   ```

   The public (anon) key lets the script check that the new password signs in and then end every operator session.
3. Sign in on the hosted site as `COMPLYRER-MO` / `platform.owner` with the new password. Check that the demo password is refused.
4. Look at the operator's recent sign-ins and make sure each one was yours. The old password was public.

A page that was already open can keep working until its access token expires (one hour by default). The old password stays in this repo's git history, so it has to be changed, not just removed from the code.
