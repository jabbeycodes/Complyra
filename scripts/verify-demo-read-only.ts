/**
 * The published demo sign-in can look around and change nothing. Real app
 * client, PostgREST, Auth, Storage and edge functions, on the disposable local
 * backend only. Runs last: it closes the demo agency the other checks write to.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { HostedApi } from '../src/data/hostedApi';
import { AGENCY_ID } from '../src/data/seed';
import { demoReadOnlyFetch } from '../src/data/demoReadOnly';
import { DEMO_PASSWORD } from '../src/data/types';
import { waitForFunctions } from '../src/testSupport/functionReadiness';

interface Backend { API_URL: string; ANON_KEY: string; SERVICE_ROLE_KEY: string; DB_URL: string }

/**
 * Every function that writes with the service key for a signed-in caller, but
 * sweep-operating-reminders: it starts only from its deploy bundle
 * (demo-lock.test.ts reads its source instead).
 */
const FUNCTIONS = [
  'invite-member', 'reset-member-password', 'apply-signature', 'notify-event', 'extract-pcsp', 'draft-shift-note',
  'schedule-hm-checklists', 'select-weekly-winners', 'delegation-ack-sweep',
];
const DEMO_LOGIN = { agencyCode: 'EVERGREEN-MO', username: 'sarah.mitchell', password: DEMO_PASSWORD };
const PLAIN = /shared demo/i;

export async function verifyDemoReadOnly(config: Backend) {
  assert.match(config.DB_URL, /@(127\.0\.0\.1|localhost):/, 'Only the disposable local backend may be tested');
  // Wrapped as the app's own client is (src/data/index.ts).
  const connect = () => createClient(config.API_URL, config.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: demoReadOnlyFetch() },
  });
  const service = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const sql = (text: string) => execFileSync('psql', [config.DB_URL, '-v', 'ON_ERROR_STOP=1', '-qAtc', text], { encoding: 'utf8' }).trim();
  const problems: string[] = [];
  const check = (ok: unknown, what: string) => { if (!ok) problems.push(what); };

  await waitForFunctions(config.API_URL, FUNCTIONS);

  // What the migration does on a project that already holds the demo agency.
  sql(`do $$ begin if to_regclass('private.demo_agencies') is not null then
    insert into private.demo_agencies (agency_id) values ('${AGENCY_ID}')
    on conflict (agency_id) do update set writes_open_until = null; end if; end $$`);

  const demo = connect();
  const api = new HostedApi(demo);
  const session = await api.signIn(DEMO_LOGIN);

  // Looking around still works.
  const workspace = await api.loadWorkspace(session);
  check(workspace.individuals.length > 0, 'the demo workspace did not load');
  await api.listNotifications().catch((error: Error) => problems.push(`the bell did not load: ${error.message}`));

  // A table, a privileged function and a file.
  const before = await service.from('sites').select('id,name').eq('agency_id', AGENCY_ID).order('id').limit(1).single();
  assert.ifError(before.error);
  const rename = (client: SupabaseClient, name: string) => client.from('sites').update({ name }).eq('id', before.data.id).select('id');
  const renamed = await rename(demo, 'Changed by a visitor');
  check(renamed.error?.code === '25006' && PLAIN.test(renamed.error.message), `a visitor renaming a house: ${renamed.error?.message ?? 'was saved'}`);
  const after = await service.from('sites').select('name').eq('id', before.data.id).single();
  check(after.data?.name === before.data.name, 'the house name on file changed');
  await service.from('sites').update({ name: before.data.name }).eq('id', before.data.id);
  check((await demo.rpc('sweep_care_screening', { p_agency_id: AGENCY_ID })).error?.code === '25006', 'a visitor wrote through a privileged function');
  const upload = (client: SupabaseClient, name: string) => client.storage.from('agency-assets')
    .upload(`agency/${AGENCY_ID}/${name}.png`, new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
  const file = await upload(demo, `visitor-${Date.now()}`);
  check(PLAIN.test(file.error?.message ?? ''), `a visitor's file: ${file.error?.message ?? 'was stored'}`);

  // The functions hold the service key, so each has to refuse for itself.
  for (const name of FUNCTIONS) {
    const { error } = await demo.functions.invoke(name, { body: { agencyId: AGENCY_ID, agency_id: AGENCY_ID, action: 'log', log_action: 'login', username: 'visitor.made', roleKey: 'dsp' } });
    const response = error?.context instanceof Response ? error.context : null;
    const body = response ? await response.json().catch(() => null) : null;
    check(response?.status === 403 && PLAIN.test(body?.error ?? ''), `${name} answered ${response?.status ?? 'success'} ${body?.error ?? ''}`);
  }

  // Nobody can lock the next visitor out.
  check((await demo.auth.updateUser({ password: 'VisitorChosen!12' })).error, 'a visitor changed the demo password');
  check((await demo.auth.updateUser({ email: 'visitor@example.test' })).error, 'a visitor changed the demo email');
  await api.changePassword(DEMO_PASSWORD, 'VisitorChosen!34').then(
    () => problems.push('the app changed the demo password'),
    (error: Error) => check(PLAIN.test(error.message), `changing the password said: ${error.message}`),
  );
  await new HostedApi(connect()).signIn(DEMO_LOGIN).catch((error: Error) => problems.push(`the next visitor could not sign in: ${error.message}`));

  // A tester's own account in the same agency still works.
  const username = `qa.readonly${Date.now()}`;
  const password = `Local-only!${crypto.randomUUID()}`;
  const tester = await service.auth.admin.createUser({ email: `${username}@example.invalid`, password, email_confirm: true,
    user_metadata: { username, full_name: 'Tester user', home_agency_id: AGENCY_ID } });
  assert.ifError(tester.error);
  assert.ifError((await service.from('memberships').insert({ user_id: tester.data.user!.id, agency_id: AGENCY_ID, role: 'administrator', role_key: 'administrator' })).error);
  const testerClient = connect();
  await new HostedApi(testerClient).signIn({ ...DEMO_LOGIN, username, password });
  const own = await rename(testerClient, before.data.name);
  check(!own.error && own.data?.length === 1, `a tester could not save: ${own.error?.message}`);
  const ownFile = await upload(testerClient, `tester-${Date.now()}`);
  check(!ownFile.error, `a tester could not add a file: ${ownFile.error?.message}`);

  // The owner can open the demo for a while (to refresh its records).
  sql(`do $$ begin if to_regclass('private.demo_agencies') is not null then
    update private.demo_agencies set writes_open_until = now() + interval '5 minutes'; end if; end $$`);
  const opened = await rename(demo, before.data.name);
  check(!opened.error && opened.data?.length === 1, `the demo did not open for the owner's refresh: ${opened.error?.message}`);

  assert.deepEqual(problems, [], 'The public demo sign-in is not read-only');
  console.log('PASS public demo sign-in reads everything and changes nothing; tester accounts still save');
}
