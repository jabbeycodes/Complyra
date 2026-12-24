/**
 * PHASE 8 — pins the database contract the family view relies on
 * (migration 20261206220000). The behavioral proof is pgTAP
 * (supabase/tests/family_viewer_access.sql); this catches a later edit
 * that silently widens the boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../../supabase/migrations/20261206220000_family_viewer_access.sql", import.meta.url), "utf8");
const home = sql.slice(sql.indexOf("create or replace function public.viewer_home()"), sql.indexOf("revoke all on function public.viewer_home()"));

test("viewer_home takes no arguments and resolves the Individual from the caller", () => {
  assert.match(home, /public\.viewer_home\(\)\s*returns jsonb/);
  assert.match(home, /r\.viewer_user_id = auth\.uid\(\)/);
  assert.match(home, /r\.revoked_at is null and r\.activated_at is not null/);
  assert.match(home, /not exists \(select 1 from public\.memberships m where m\.user_id = auth\.uid\(\)\)/);
});

test("viewer_home reads only the four section sources", () => {
  const tables = [...home.matchAll(/from public\.([a-z_]+)/g)].map((m) => m[1]);
  const allowed = new Set([
    "individual_relationships", "individual_profiles", "individuals", "isp_programs", "isp_program_tasks",
    "appointments", "medications", "audit_events", "memberships",
  ]);
  for (const table of tables) assert.ok(allowed.has(table), `viewer_home reads ${table}`);
  for (const forbidden of ["ger_reports", "personal_spending", "chart_files", "shift_notes", "behavior", "documents"]) {
    assert.equal(home.includes(forbidden), false, forbidden);
  }
});

test("every RLS table gets the restrictive viewer guard; profiles keeps own-row read only", () => {
  assert.match(sql, /as restrictive for all to authenticated/);
  assert.match(sql, /c\.relrowsecurity\s+and c\.relname <> 'profiles'/);
  assert.match(sql, /select private\.apply_viewer_guard_all\(\);/);
  for (const cmd of ["insert", "update", "delete"]) {
    assert.match(sql, new RegExp(`viewer_account_guard_${cmd} on public\\.profiles as restrictive`));
  }
  assert.match(sql, /viewer_account_guard on storage\.objects as restrictive/);
});

test("activation is service-role only and tokens are stored as hashes", () => {
  assert.match(sql, /token_hash bytea not null unique/);
  assert.match(sql, /grant execute on function public\.viewer_activation_claim\(text, uuid\),\s*public\.viewer_activation_finish\(uuid, uuid, uuid, boolean\)\s*to service_role/);
  assert.match(sql, /revoke all on private\.viewer_activations from public, anon, authenticated/);
});

test("grant, change, renew, revoke and activation each write an audit event", () => {
  for (const action of ["viewer.access_granted", "viewer.relationship_changed", "viewer.activation_renewed", "viewer.access_revoked", "viewer.activated"]) {
    assert.ok(sql.includes(`'${action}'`), action);
  }
});

test("only administrators and house managers can manage access", () => {
  assert.match(sql, /private\.role_key_in\(p_agency_id, '\{administrator,house_manager\}'\)/);
});
