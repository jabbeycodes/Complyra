# The public demo sign-in

The sign-in page shows a username and password for the fictional Evergreen
agency. Anyone can use them, so those accounts can look around and change
nothing. A refused save reads: "This is the shared demo, so changes are not
saved."

| Account | Can save? |
| --- | --- |
| Evergreen staff with the published password | No |
| Evergreen tester accounts (username `qa.*`, private passwords) | Yes |
| Other agencies, the platform owner | Yes, as before |
| Evergreen in a local demo build (in the browser only) | Yes |

Give a tester account a private password. Any other new Evergreen account is
read-only.

## How it is held

`supabase/migrations/20270101180000_public_demo_read_only.sql`:

- **Records:** the request hook makes the demo's database transaction read-only,
  so PostgreSQL refuses every write, including inside `SECURITY DEFINER`
  functions. New tables and functions need nothing extra.
- **Files:** restrictive policies on `storage.objects`.
- **The sign-in itself:** a trigger on `auth.users` keeps the password, email
  and phone.
- **Edge functions:** one that writes with the service key for a signed-in
  caller must call `demoWritesLocked` (`supabase/functions/_shared/demo-lock.ts`)
  before it does anything. Add new ones to `FUNCTIONS` in
  `scripts/verify-demo-read-only.ts`.

## Refreshing the demo records

There is no automatic reset. Visitors can't change anything, so there is nothing
for one to undo. To refresh the sample dates, the owner runs this in the
Supabase SQL editor, then `npm run seed:evergreen-showcase`:

```sql
update private.demo_agencies set writes_open_until = now() + interval '1 hour';
```

Visitors can save during that hour too. It closes by itself; to close it sooner,
set `writes_open_until` to `null`.

## On a new project

The migration lists the demo agency only if it is already there. After seeding a
new hosted project, run:

```sql
insert into private.demo_agencies (agency_id)
select id from public.agencies where agency_code = 'EVERGREEN-MO'
on conflict do nothing;
```
