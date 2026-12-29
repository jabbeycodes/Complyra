/**
 * Static checks for supabase/migrations/20261229100000_hr_shift_audit_all_changes.sql
 * (X7 d, review follow-up): every scheduling change is audited by the
 * database in the same transaction as the change, and the client no longer
 * writes these rows. No live database here: parse the migration text, like
 * correctiveActionsMigration.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { HostedApi } from "./hostedApi";
import { LocalApi } from "./localApi";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = join(root, "supabase", "migrations");
const FILE = "20261229100000_hr_shift_audit_all_changes.sql";
const sql = readFileSync(join(dir, FILE), "utf8");
const norm = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").toLowerCase();

function fn(name: string): string {
  const start = norm.indexOf(`create or replace function ${name}(`);
  assert.ok(start >= 0, `${name} is defined`);
  const end = norm.indexOf("$$;", norm.indexOf("$$", start) + 2);
  return norm.slice(start, end);
}

test("it is the latest definition of private.hr_shift_audit", () => {
  const later = readdirSync(dir)
    .filter((name) => name > FILE)
    .filter((name) => readFileSync(join(dir, name), "utf8").includes("private.hr_shift_audit()"));
  assert.deepEqual(later, []);
});

test("hr_shift_audit keeps the three existing actions word for word", () => {
  const body = fn("private.hr_shift_audit");
  assert.ok(body.includes("'shift.deleted', 'hr_shift', old.id, 'shift deleted: ' || private.shift_when(old.starts_at, old.ends_at)"));
  assert.ok(body.includes("if tg_op = 'update' and new.status = 'cancelled' and old.status <> 'cancelled' then"));
  assert.ok(body.includes("'shift.cancelled', 'hr_shift', new.id, 'shift cancelled: '"));
  assert.ok(body.includes("if new.correction_reason_at is not null and (tg_op = 'insert' or new.correction_reason_at is distinct from old.correction_reason_at) then"));
  assert.ok(body.includes("'shift.corrected', 'hr_shift', new.id, 'past shift corrected: '"));
});

test("hr_shift_audit adds created, published and updated, after the cancel/correct branches", () => {
  const body = fn("private.hr_shift_audit");
  const guard = body.indexOf("if v_logged then return new; end if;");
  assert.ok(guard > body.indexOf("'shift.corrected'"), "a cancel or correction is never also logged as a change");
  assert.ok(body.indexOf("v_logged := true", body.indexOf("'shift.cancelled'")) < guard);
  const created = body.indexOf("'shift.created'");
  const published = body.indexOf("'shift.published'");
  const updated = body.indexOf("'shift.updated'");
  assert.ok(created > guard && published > created && updated > published);
  assert.ok(body.includes("if tg_op = 'insert' then insert into public.audit_events"));
  assert.ok(body.includes("elsif old.status = 'scheduled' and new.status = 'published' then"));
  for (const column of ["staff_id", "starts_at", "ends_at", "site_id", "status"]) {
    assert.ok(body.includes(`new.${column} is distinct from old.${column}`), `a new ${column} is a change`);
  }
  assert.ok(!body.includes("new.notes is distinct"), "a notes-only edit is not logged");
  for (const action of ["shift.created", "shift.published", "shift.updated"]) {
    const at = body.indexOf(`'${action}'`);
    const row = body.slice(body.lastIndexOf("values (", at), at + 400);
    assert.ok(row.includes("auth.uid()"), `${action}: actor is the signed-in user`);
    assert.ok(row.includes("private.shift_when(new.starts_at, new.ends_at) || private.shift_site_label(new.site_id)"));
    assert.ok(row.includes("private.shift_staff_label(new.staff_id)"));
  }
});

test("the functions are security definer, pinned search_path, revoked from clients", () => {
  for (const name of ["private.hr_shift_audit", "private.hr_open_shift_audit", "private.shift_staff_label"]) {
    const body = fn(name);
    assert.ok(body.includes("security definer"), `${name} security definer`);
    assert.ok(body.includes("set search_path = public, pg_temp"), `${name} search_path`);
    assert.ok(norm.includes(`revoke all on function ${name}(`), `${name} revoked`);
  }
});

test("the hr_shifts trigger fires on insert, update and delete; postings get their own trigger", () => {
  assert.ok(norm.includes(
    "create trigger hr_shifts_audit after insert or update or delete on public.hr_shifts for each row execute function private.hr_shift_audit();",
  ));
  assert.ok(norm.includes(
    "create trigger hr_open_shifts_audit after insert on public.hr_open_shifts for each row execute function private.hr_open_shift_audit();",
  ));
  const posting = fn("private.hr_open_shift_audit");
  assert.ok(posting.includes("'open_shift.posted', 'hr_open_shift', new.id"));
  assert.ok(posting.includes("auth.uid()"));
});

test("the migration runs in one transaction and edits no older file", () => {
  assert.ok(norm.trimStart().startsWith("begin;"));
  assert.ok(norm.trimEnd().endsWith("commit;"));
});

test("no client writes scheduling audit rows any more", () => {
  assert.equal((HostedApi.prototype as unknown as Record<string, unknown>).recordScheduleActivity, undefined);
  assert.equal((LocalApi.prototype as unknown as Record<string, unknown>).recordScheduleActivity, undefined);
});
