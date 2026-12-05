import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const dir = 'supabase/migrations';
const fix = `${dir}/20261204190000_weekly_jobs_key_from_vault.sql`;

test('no migration carries a literal key in a cron call', () => {
  for (const name of readdirSync(dir)) {
    const sql = readFileSync(`${dir}/${name}`, 'utf8');
    assert.doesNotMatch(sql, /Bearer eyJ/, name);
    // Templates, even commented out, read the key from Vault, so a pasted copy carries no key.
    assert.doesNotMatch(sql, /Bearer <service_role_key>/, name);
  }
});

test('both weekly jobs read their URL and key from Vault at run time', () => {
  assert.ok(existsSync(fix));
  const sql = readFileSync(fix, 'utf8');
  for (const [job, fn] of [
    ['schedule-hm-checklists-sunday', 'schedule-hm-checklists'],
    ['select-weekly-winners-sunday', 'select-weekly-winners'],
  ]) {
    assert.ok(sql.includes(`'${job}'`), job);
    assert.ok(sql.includes(`'${fn}'`), fn);
  }
  assert.match(sql, /where name = 'project_url'/);
  assert.match(sql, /where name = 'sweep_service_role_key'/);
  assert.match(sql, /'\/functions\/v1\/%s'/);
  assert.match(sql, /cron\.alter_job/);
});
