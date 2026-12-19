/**
 * binderContactAudit.test.ts — BINDER-CONTACT-AUDIT (PR #411 retest, step 5):
 * binder emergency-contact changes write server-side Activity entries.
 *
 * The audit trail is written by a trigger on hr_emergency_contacts
 * (20261207120000), in the pattern of #411's binder document trigger. The
 * behavior is proven row by row in pgTAP
 * (supabase/tests/binder_emergency_contact_audit.sql): one entry for an
 * address change with the editor as actor and old → new values, none for a
 * save that changes nothing. These tests pin the migration contract and the
 * hosted write path the trigger relies on.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261207120000_binder_emergency_contact_audit.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("binder emergency-contact audit (migration contract)", () => {
  test("an after insert / update / delete trigger audits emergency contacts", () => {
    assert.match(migration, /create or replace function private\.audit_emergency_contact\(\)/);
    assert.match(migration, /drop trigger if exists hr_emergency_contacts_audit on public\.hr_emergency_contacts;/);
    assert.match(migration, /after insert or update or delete on public\.hr_emergency_contacts/);
    assert.match(migration, /security definer/);
    assert.match(migration, /revoke all on function private\.audit_emergency_contact\(\) from public;/);
  });

  test("added, changed and removed each write their own action", () => {
    for (const action of [
      "binder.emergency_contact_added",
      "binder.emergency_contact_updated",
      "binder.emergency_contact_removed",
    ]) {
      assert.ok(migration.includes(`'${action}'`), `missing ${action}`);
    }
    assert.ok(migration.includes("'hr_emergency_contact'"));
  });

  test("entries use the #411 writer and metadata shape (actor, subject staff id)", () => {
    assert.ok(
      migration.includes(
        "insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)",
      ),
    );
    assert.ok(migration.includes("jsonb_build_object('staff_id', new.staff_id"));
    assert.ok(migration.includes("jsonb_build_object('staff_id', old.staff_id"));
    assert.match(migration, /v_actor := coalesce\(v_uid, new\.updated_by\);/);
  });

  test("every contact field is diffed, the address included, with old → new", () => {
    for (const col of ["contact_name", "relationship", "phone", "alternate_phone", "address"]) {
      assert.match(migration, new RegExp(`'${col}', '[a-z ]+', old\\.${col}, new\\.${col}`), col);
    }
    assert.ok(migration.includes("jsonb_build_object('from', old_value, 'to', new_value)"));
    assert.ok(migration.includes("'changed_fields', to_jsonb(changed)"));
  });

  test("a save that changes nothing writes no entry", () => {
    assert.match(migration, /if cardinality\(parts\) = 0 then\s+return null;/);
    // Blank and missing compare equal, so '' → null is not a change.
    assert.ok(migration.includes("old_value := nullif(btrim(field.before_value), '');"));
  });

  test("a cascade delete is never blocked by the audit write", () => {
    assert.match(
      migration,
      /if not exists \(select 1 from public\.agencies where id = v_agency\)\s+or not exists \(select 1 from public\.profiles where id = v_staff\) then\s+return null;/,
    );
  });

  test("the migration is idempotent and changes no schema", () => {
    assert.ok(!/\bcreate function\b/i.test(migration), "functions use create or replace");
    assert.ok(!/^create table/im.test(migration));
    assert.ok(!/^alter table/im.test(migration));
  });
});

/* The trigger diffs the row the hosted store writes; the store must keep
 * sending the full contact (every audited field) on each save, with blanks
 * as null, so unchanged fields compare equal. */
type Call = { table: string; op: string; payload?: unknown };

function fakeClient(existing: Record<string, unknown> | null) {
  const calls: Call[] = [];
  const builder = (table: string) => {
    let op = "select";
    let payload: unknown;
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      update: (p: unknown) => ((op = "update"), (payload = p), chain),
      insert: (p: unknown) => ((op = "insert"), (payload = p), chain),
      maybeSingle: async () => {
        calls.push({ table, op });
        return { data: existing, error: null };
      },
      single: async () => {
        calls.push({ table, op, payload });
        return {
          data: {
            id: "contact-1",
            agency_id: "agency-1",
            staff_id: "staff-1",
            ...(payload as Record<string, unknown>),
          },
          error: null,
        };
      },
    };
    return chain;
  };
  return { client: { from: builder } as unknown as SupabaseClient, calls };
}

describe("hosted emergency-contact save (what the trigger diffs)", () => {
  test("an address change is one update carrying every audited field", async () => {
    const { client, calls } = fakeClient({ id: "contact-1" });
    const store = new SupabaseHrStore(client, "agency-1", "hr-1");
    await store.saveEmergencyContact("staff-1", {
      contactName: " Test Contact ",
      relationship: "Sibling",
      phone: "573-555-0101",
      alternatePhone: "",
      address: "34 Oak Ave, Columbia, MO 65203",
    });
    const writes = calls.filter((c) => c.op !== "select");
    assert.equal(writes.length, 1, "exactly one write per save");
    assert.equal(writes[0].op, "update");
    assert.deepEqual(writes[0].payload, {
      agency_id: "agency-1",
      staff_id: "staff-1",
      contact_name: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
      alternate_phone: null,
      address: "34 Oak Ave, Columbia, MO 65203",
      updated_by: "hr-1",
    });
  });

  test("a first save inserts, which the trigger records as added", async () => {
    const { client, calls } = fakeClient(null);
    const store = new SupabaseHrStore(client, "agency-1", "staff-1");
    await store.saveEmergencyContact("staff-1", {
      contactName: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
    });
    const writes = calls.filter((c) => c.op !== "select");
    assert.deepEqual(
      writes.map((c) => c.op),
      ["insert"],
    );
  });
});
