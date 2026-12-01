begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);
select set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- F-2 (20261112220000): a rejected application no longer squats its
-- provider code. The partial unique index keeps at most one LIVE holder
-- per code; rejected rows keep the code as history, and sign_in_resolve
-- (formerly resolve_login) prefers the live row when one username exists under both.

insert into agencies (id, name, agency_code, state_code, status) values
 ('a2000000-0000-0000-0000-000000000001','Rejected applicant','CODETEST-MO','MO','rejected');

select lives_ok($$insert into agencies (id, name, agency_code, state_code, status)
  values ('a2000000-0000-0000-0000-000000000002','Second applicant','CODETEST-MO','MO','pending')$$,
  'A live application can take a code a rejected row still shows');

select throws_ok($$insert into agencies (id, name, agency_code, state_code, status)
  values ('a2000000-0000-0000-0000-000000000003','Third applicant','CODETEST-MO','MO','active')$$,
  '23505', null, 'A second live holder of the same code is refused');

select lives_ok($$insert into agencies (id, name, agency_code, state_code, status)
  values ('a2000000-0000-0000-0000-000000000004','Fourth applicant','CODETEST-MO','MO','rejected')$$,
  'Another rejected row may share the code as history');

insert into auth.users (id, email) values
 ('d2000000-0000-0000-0000-000000000001','shared.admin@codetest-mo.complyrer.user'),
 ('d2000000-0000-0000-0000-000000000002','shared.admin+a2000000@codetest-mo.complyrer.user'),
 ('d2000000-0000-0000-0000-000000000003','only.rejected@codetest-mo.complyrer.user');
update profiles set username = 'shared.admin',
  home_agency_id = 'a2000000-0000-0000-0000-000000000001'
 where id = 'd2000000-0000-0000-0000-000000000001';
update profiles set username = 'shared.admin',
  home_agency_id = 'a2000000-0000-0000-0000-000000000002'
 where id = 'd2000000-0000-0000-0000-000000000002';
update profiles set username = 'only.rejected',
  home_agency_id = 'a2000000-0000-0000-0000-000000000001'
 where id = 'd2000000-0000-0000-0000-000000000003';

select is((select email from public.sign_in_resolve('CODETEST-MO', 'shared.admin')),
  'shared.admin+a2000000@codetest-mo.complyrer.user',
  'sign_in_resolve signs in the live agency admin when a username exists under both rows');

select is((select email from public.sign_in_resolve('CODETEST-MO', 'only.rejected')),
  'only.rejected@codetest-mo.complyrer.user',
  'A username that exists only on the rejected row still resolves to it');

-- Audit S1: two live accounts tied at the best rank resolve to nobody, not to
-- whichever row Postgres returns first.
insert into auth.users (id, email) values
 ('d2000000-0000-0000-0000-000000000004','twin@codetest-mo.complyrer.user'),
 ('d2000000-0000-0000-0000-000000000005','twin@elsewhere.complyrer.user');
update profiles set username = 'twin.one', home_agency_id = 'a2000000-0000-0000-0000-000000000002'
 where id = 'd2000000-0000-0000-0000-000000000004';
update profiles set username = 'twin.two', home_agency_id = 'a2000000-0000-0000-0000-000000000002'
 where id = 'd2000000-0000-0000-0000-000000000005';
select is((select count(*)::int from public.sign_in_resolve('CODETEST-MO', 'twin')), 0,
  'An email prefix shared by two live accounts is ambiguous and resolves to nobody');
select is((select email from public.sign_in_resolve('CODETEST-MO', 'twin.one')),
  'twin@codetest-mo.complyrer.user',
  'An exact username still resolves when email prefixes collide');

-- The public lookup is gone and the new helpers are not callable by browsers.
select hasnt_function('public', 'resolve_login', array['text','text'],
  'resolve_login no longer exists');
select ok(not has_function_privilege('anon', 'public.sign_in_resolve(text,text)', 'execute')
      and not has_function_privilege('authenticated', 'public.sign_in_resolve(text,text)', 'execute'),
  'Browsers cannot call sign_in_resolve');
select ok(not has_function_privilege('anon', 'public.sign_in_record_failure(text[])', 'execute')
      and not has_function_privilege('anon', 'public.sign_in_allowed(text[],int[],int)', 'execute')
      and not has_function_privilege('anon', 'public.sign_in_clear(text)', 'execute'),
  'Browsers cannot read or reset the sign-in throttle');

select * from finish();
rollback;
