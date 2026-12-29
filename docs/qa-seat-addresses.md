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

## Pilot one address before merging

Browsers and password managers differ: some keep logins per exact address,
others offer one login across all of `complyrer.com`. Find out with one seat.

1. In Cloudflare, open the `complyrer-app` Worker, then Settings, Domains &
   Routes, Add, Custom domain, and enter `qa-dsp.complyrer.com`. Cloudflare
   makes the DNS record and certificate. Every deploy from a `main` without
   this change removes it again, because Wrangler replaces the Worker's domains
   with the list in `wrangler.jsonc`. Hold merges until the pilot is done, or
   add it back after each deploy.
2. Open the address and check that the sign-in page loads. A new address can
   take about 30 minutes to answer; wait rather than removing and re-adding it.
3. In the QA browser, save the DSP test login for that exact address, using
   secure entry. Never put a password in chat, email or this repo.
4. Enter the test agency's provider code and sign in. The username must stay
   the DSP one, and the app must show the DSP role.
5. Open `secure.complyrer.com` in the same browser. The program manager's saved
   login and session must be unchanged.

If the wrong login still fills in, do not merge. That browser matches on the
whole domain, so the seats need unrelated domains (for example one
`*.pages.dev` project each) rather than sibling addresses.

## After merging

The deploy on `main` creates the other addresses. The deploy token must be
allowed to add custom domains; check that the deploy run is green and that each
address loads. Then repeat steps 3 and 4 for each seat.

If a seat has no account, an administrator of the test agency adds one from
Staff with the right role and a new username, leaves "Email the activation
invitation" off, and copies the activation link. The link points at the address
the administrator is using, so change its host to the new seat's address before
opening it. Otherwise the new account would sign in at the administrator's
address.

Supabase needs no change: staff sign-in does not use redirects, and the edge
functions accept any origin. "Forgot password" links still open on
`secure.complyrer.com`. Other links copied inside the app, such as a password
reset or signing link, also open at the address they were copied from.

## Removing an address

Delete its line from `wrangler.jsonc` and deploy, then delete its certificate in
Cloudflare under SSL/TLS, Edge Certificates.
