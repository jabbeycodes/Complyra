# QA seat addresses

QA walks the app as every role. The accounts were already separate, but they
all signed in at `secure.complyrer.com`, where the test browser's one saved
login filled over whatever seat was typed. Signing in as a second seat also
replaced the first seat's session, because a browser keeps one session per
address.

Each role now has its own address (`routes` in `wrangler.jsonc`):

| Seat | Address |
| --- | --- |
| Administrator | `qa-administrator.complyrer.com` |
| House manager | `qa-house-manager.complyrer.com` |
| Program manager | `qa-program-manager.complyrer.com` |
| DSP | `qa-dsp.complyrer.com` |
| Nurse | `qa-nurse.complyrer.com` |
| HR | `qa-hr.complyrer.com` |
| Auditor | `qa-auditor.complyrer.com` |

These are the same Worker, build and database as `secure.complyrer.com`. An
address gives no access and picks no role: the account does. Use them only with
test accounts in a test agency.

## After the merge deploys

The deploy on `main` creates the addresses; Cloudflare makes each DNS record and
certificate. Wrangler replaces the Worker's domains with the list in
`wrangler.jsonc`, so an address added by hand in Cloudflare is removed by the
next deploy. Only this list keeps it.

1. Check that the deploy run is green and its log lists `secure` and all seven
   `qa-*` addresses. If the domain step is refused, the deploy token cannot add
   custom domains: fix the token or revert, because every later deploy will fail
   the same way.
2. Check that each address loads. A new one can take about 30 minutes; wait
   rather than removing and re-adding it.
3. After the next unrelated deploy, check them all again.

## Test the seats side by side

Browsers and password managers differ: some keep logins per exact address,
others offer one login across all of `complyrer.com`. Start with the DSP seat,
and go on to the others only if it passes.

1. Sign in at `secure.complyrer.com` as the program manager and leave it open.
2. In the same browser, open the seat's exact address. Save that seat's test
   login for that address, using secure entry. Never put a password in chat,
   email or this repo.
3. Enter the test agency's provider code. Read the code and username back before
   submitting: they must be this seat's. Five wrong passwords lock the account
   for 15 minutes.
4. Sign in. The app must show the seat's role, and still show it after a reload.
5. Reload `secure.complyrer.com`. The program manager must still be signed in,
   and the login saved there must be unchanged.

The app signs out an idle session (after 30 minutes unless the agency changed
it). A sign-out after that long is not a failure; sign in again and repeat the
step.

If the wrong login fills in and cannot be replaced, stop. That browser matches on
the whole domain, so the seats need unrelated domains (for example one
`*.pages.dev` project each) rather than sibling addresses. Remove these as below.

If a seat has no account, an administrator of the test agency adds one from
Staff with the right role and a new username, leaves "Email the activation
invitation" off, and copies the activation link. The link points at the address
the administrator is using, so change its host to the new seat's address before
opening it. Otherwise the new account would sign in at the administrator's
address.

Password reset links, whether from "Forgot password" or made by an
administrator, open on `secure.complyrer.com`. Change the host to the seat's
address before opening one, or the browser may save that seat's password over
the login kept for `secure`.

Supabase needs no change: staff sign-in does not use redirects, and the edge
functions accept any origin. Signing links copied inside the app open at the
address they were copied from.

## Removing an address

Delete its line from `wrangler.jsonc` and deploy, then delete its certificate in
Cloudflare under SSL/TLS, Edge Certificates.
