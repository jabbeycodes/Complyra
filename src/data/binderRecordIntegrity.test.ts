/**
 * binderRecordIntegrity.test.ts — BINDER-INTEGRITY (partner QA binder
 * completion test, 2026-12-06), items 1–4:
 *
 *   1. A wallet file's "obtained on" date entered on a file already on file
 *      is saved and survives a fresh binder load; a replacement upload that
 *      does not touch the date keeps it (local + hosted store).
 *   2. The staff emergency contact carries an optional address end to end
 *      (store round trip, the line every contact surface shows).
 *   3. The migration audits binder upload / replace / verify / return /
 *      date changes (pgTAP: supabase/tests/binder_record_integrity.sql).
 *   4. The Certificates page copy promises "manage" only to managing seats.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHrStore, SupabaseHrStore } from "./hrStore";
import { deriveBinder, emergencyContactLine, type BinderEvidence } from "./newHireBinder";
import {
  canEditObtainedDate,
  obtainedDateForUpload,
  obtainedDateNeedsSave,
  obtainedDateShown,
} from "../features/newHireBinder/obtainedDate";
import { certificatesByStaffCopy } from "../features/certificates/certificatesCopy";
import { certificateExpiredPayload } from "../features/notifications/notify";

const AGENCY = "agency-binder-integrity";
const STAFF = "staff-binder-integrity";
const ADMIN = "admin-binder-integrity";

/* ------------------------------ localStorage ----------------------------- */

// Two store instances over one shared storage = a fresh binder load.
function installLocalStorageShim(): void {
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (key: string, value: string) => saved.set(key, value),
      getItem: (key: string) => saved.get(key) ?? null,
      removeItem: (key: string) => saved.delete(key),
    },
  });
}

function pdf(name: string): File {
  return new File(["%PDF-1.4 fake"], name, { type: "application/pdf" });
}

const staffStore = () => createHrStore({ agencyId: AGENCY, userId: STAFF, roleKey: "dsp" });
const adminStore = () =>
  createHrStore({ agencyId: AGENCY, userId: ADMIN, roleKey: "administrator" });

describe("item 1 — obtained date persistence (local store)", () => {
  beforeEach(installLocalStorageShim);
  afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

  test("a date saved on a verified MVR survives a fresh binder load", async () => {
    const uploaded = await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr.pdf"),
      uploaderName: "Test Worker",
    });
    assert.equal(uploaded.obtainedOn, null);
    await adminStore().verifyBinderDocument(uploaded.id, "Test Admin");
    // The partner path: the date is entered after the file is on file.
    await adminStore().setBinderDocumentObtainedOn(uploaded.id, "2026-11-01");

    const fresh = await adminStore().listBinderDocuments(STAFF);
    const mvr = fresh.find((d) => d.itemKey === "mvr");
    assert.equal(mvr?.obtainedOn, "2026-11-01", "the date is on the stored record");
    assert.equal(mvr?.status, "verified", "a verifier's date keeps the file verified");

    // And the binder row shows it.
    const binder = await adminStore().getBinder(STAFF);
    const evidence: BinderEvidence = {
      certificates: [],
      trainingProfile: null,
      documentAcks: [],
      walletDocuments: fresh,
      emergencyContact: null,
    };
    const derived = deriveBinder(binder, evidence, "2026-12-07");
    const row = derived.sections.flatMap((s) => s.items).find((r) => r.item.key === "mvr");
    assert.match(row?.note ?? "", /obtained/i);
  });

  test("a replacement file without a new date keeps the date on file", async () => {
    const store = staffStore();
    await store.uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr.pdf"),
      obtainedOn: "2026-11-01",
      uploaderName: "Test Worker",
    });
    await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr-clearer-scan.pdf"),
      obtainedOn: obtainedDateForUpload(undefined),
      uploaderName: "Test Worker",
    });
    const [doc] = await staffStore().listBinderDocuments(STAFF);
    assert.equal(doc.fileName, "mvr-clearer-scan.pdf");
    assert.equal(doc.obtainedOn, "2026-11-01");
  });

  test("an explicit null still clears the date on a replacement", async () => {
    await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr.pdf"),
      obtainedOn: "2026-11-01",
      uploaderName: "Test Worker",
    });
    await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr-2.pdf"),
      obtainedOn: obtainedDateForUpload(""),
      uploaderName: "Test Worker",
    });
    const [doc] = await staffStore().listBinderDocuments(STAFF);
    assert.equal(doc.obtainedOn, null);
  });

  test("a non-verifier's date change on a verified file re-opens verification", async () => {
    const doc = await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr.pdf"),
      obtainedOn: "2026-11-01",
      uploaderName: "Test Worker",
    });
    await adminStore().verifyBinderDocument(doc.id, "Test Admin");
    const changed = await staffStore().setBinderDocumentObtainedOn(doc.id, "2026-11-02");
    assert.equal(changed.obtainedOn, "2026-11-02");
    assert.equal(changed.status, "on_file");
    assert.equal(changed.verifiedBy, null);
  });

  test("a malformed date is refused, not stored", async () => {
    const doc = await staffStore().uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr.pdf"),
      uploaderName: "Test Worker",
    });
    await assert.rejects(
      () => staffStore().setBinderDocumentObtainedOn(doc.id, "11/01/2026"),
      /calendar date/,
    );
  });
});

/* ---------------------------- hosted store ------------------------------- */

interface Recorded {
  table: string;
  op: string;
  payload?: unknown;
}

function recordingClient(existing: Record<string, unknown> | null) {
  const calls: Recorded[] = [];
  const client = {
    from: (table: string) => {
      let op = "select";
      let payload: unknown;
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.update = (p: unknown) => {
        op = "update";
        payload = p;
        calls.push({ table, op, payload });
        return chain;
      };
      chain.insert = (p: unknown) => {
        op = "insert";
        payload = p;
        calls.push({ table, op, payload });
        return chain;
      };
      chain.maybeSingle = async () => ({ data: existing, error: null });
      chain.single = async () => ({
        data: {
          id: "doc-1",
          agency_id: AGENCY,
          staff_id: STAFF,
          created_at: "2026-11-01T00:00:00Z",
          updated_at: "2026-11-01T00:00:00Z",
          updated_by: STAFF,
          uploaded_by: STAFF,
          ...(payload as Record<string, unknown>),
        },
        error: null,
      });
      return chain;
    },
    storage: {
      from: () => ({ upload: async () => ({ error: null }) }),
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("item 1 — obtained date persistence (hosted store)", () => {
  test("setBinderDocumentObtainedOn writes only obtained_on", async () => {
    const { client, calls } = recordingClient(null);
    const store = new SupabaseHrStore(client, AGENCY, ADMIN);
    const doc = await store.setBinderDocumentObtainedOn("doc-1", "2026-11-01");
    assert.deepEqual(calls, [
      { table: "hr_binder_documents", op: "update", payload: { obtained_on: "2026-11-01" } },
    ]);
    assert.equal(doc.obtainedOn, "2026-11-01");
  });

  test("a hosted replacement without a date carries the stored date forward", async () => {
    const { client, calls } = recordingClient({ id: "doc-1", obtained_on: "2026-11-01" });
    const store = new SupabaseHrStore(client, AGENCY, STAFF);
    (store as unknown as { getBinder: () => Promise<{ id: string }> }).getBinder = async () => ({
      id: "binder-1",
    });
    await store.uploadBinderDocument({
      staffId: STAFF,
      itemKey: "mvr",
      file: pdf("mvr-2.pdf"),
      uploaderName: "Test Worker",
    });
    const update = calls.find((c) => c.op === "update");
    assert.equal((update?.payload as Record<string, unknown>).obtained_on, "2026-11-01");
  });

  test("a hosted emergency contact save sends the address", async () => {
    const { client, calls } = recordingClient(null);
    const store = new SupabaseHrStore(client, AGENCY, STAFF);
    const saved = await store.saveEmergencyContact(STAFF, {
      contactName: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
      address: "  12 Elm St, Columbia, MO 65201 ",
    });
    const insert = calls.find((c) => c.op === "insert");
    assert.equal(
      (insert?.payload as Record<string, unknown>).address,
      "12 Elm St, Columbia, MO 65201",
    );
    assert.equal(saved.address, "12 Elm St, Columbia, MO 65201");
  });
});

describe("item 1 — the Obtained input rules", () => {
  test("upload value: untouched keeps the stored date, cleared sends null", () => {
    assert.equal(obtainedDateForUpload(undefined), undefined);
    assert.equal(obtainedDateForUpload(""), null);
    assert.equal(obtainedDateForUpload("2026-11-01"), "2026-11-01");
  });

  test("the input shows the draft, else the stored date", () => {
    assert.equal(obtainedDateShown(undefined, { obtainedOn: "2026-11-01" }), "2026-11-01");
    assert.equal(obtainedDateShown("2026-11-05", { obtainedOn: "2026-11-01" }), "2026-11-05");
    assert.equal(obtainedDateShown(undefined, null), "");
  });

  test("a changed date on a file on file needs saving; no file → rides with upload", () => {
    assert.equal(obtainedDateNeedsSave("2026-11-01", { obtainedOn: null }), true);
    assert.equal(obtainedDateNeedsSave("2026-11-01", { obtainedOn: "2026-11-01" }), false);
    assert.equal(obtainedDateNeedsSave(undefined, { obtainedOn: "2026-11-01" }), false);
    assert.equal(obtainedDateNeedsSave("", { obtainedOn: "2026-11-01" }), true);
    assert.equal(obtainedDateNeedsSave("2026-11-01", null), false);
  });

  test("only a verifier may change a verified file's date", () => {
    assert.equal(canEditObtainedDate({ status: "verified" }, true, false), false);
    assert.equal(canEditObtainedDate({ status: "verified" }, true, true), true);
    assert.equal(canEditObtainedDate({ status: "on_file" }, true, false), true);
    assert.equal(canEditObtainedDate(null, true, false), true);
    assert.equal(canEditObtainedDate(null, false, true), false);
  });
});

/* ---------------------------- item 2 ------------------------------------ */

describe("item 2 — emergency contact address", () => {
  beforeEach(installLocalStorageShim);
  afterEach(() => Reflect.deleteProperty(globalThis, "localStorage"));

  test("address saves, reads back on a fresh load, and prints on the contact line", async () => {
    await staffStore().saveEmergencyContact(STAFF, {
      contactName: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
      address: "12 Elm St, Columbia, MO 65201",
    });
    const read = await adminStore().getEmergencyContact(STAFF);
    assert.equal(read?.address, "12 Elm St, Columbia, MO 65201");
    assert.equal(
      emergencyContactLine(read!),
      "Test Contact (Sibling) · 573-555-0101 · 12 Elm St, Columbia, MO 65201",
    );
  });

  test("address is optional; a blank address stores null and the line is unchanged", async () => {
    const saved = await staffStore().saveEmergencyContact(STAFF, {
      contactName: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
      address: "   ",
    });
    assert.equal(saved.address, null);
    assert.equal(emergencyContactLine(saved), "Test Contact (Sibling) · 573-555-0101");
  });

  test("the binder's emergency-contact row shows the address", async () => {
    const contact = await staffStore().saveEmergencyContact(STAFF, {
      contactName: "Test Contact",
      relationship: "Sibling",
      phone: "573-555-0101",
      address: "12 Elm St",
    });
    const binder = await staffStore().getBinder(STAFF);
    const derived = deriveBinder(
      binder,
      {
        certificates: [],
        trainingProfile: null,
        documentAcks: [],
        walletDocuments: [],
        emergencyContact: contact,
      } satisfies BinderEvidence,
      "2026-12-07",
    );
    const row = derived.sections.flatMap((s) => s.items).find((r) => r.item.kind === "profile");
    assert.match(row?.note ?? "", /12 Elm St/);
  });
});

/* ---------------------------- item 3 ------------------------------------ */

const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261207090000_binder_record_integrity.sql",
    import.meta.url,
  ),
  "utf8",
);

describe("item 3 — binder document audit (migration contract)", () => {
  test("an after-insert-or-update trigger audits binder documents", () => {
    assert.match(migration, /create or replace function private\.audit_binder_document\(\)/);
    assert.match(migration, /drop trigger if exists hr_binder_documents_audit on public\.hr_binder_documents;/);
    assert.match(migration, /after insert or update on public\.hr_binder_documents/);
  });

  test("every binder document action writes its own audit action", () => {
    for (const action of [
      "binder.document_uploaded",
      "binder.document_replaced",
      "binder.document_verified",
      "binder.document_returned",
      "binder.document_date_changed",
    ]) {
      assert.ok(migration.includes(`'${action}'`), `missing ${action}`);
    }
  });

  test("entries name actor, subject staff member, and document", () => {
    assert.ok(migration.includes("insert into public.audit_events (agency_id, actor_id, action, target_type, target_id, detail, metadata)"));
    assert.ok(migration.includes("'hr_binder_document'"));
    assert.ok(migration.includes("jsonb_build_object('staff_id', new.staff_id"));
    assert.match(migration, /private\.binder_document_label\(new\.binder_id, new\.item_key\)/);
  });

  test("the label lookup can never block an upload", () => {
    assert.match(migration, /exception when others then\s+v_label := null;/);
  });

  test("the migration is idempotent", () => {
    assert.ok(migration.includes("add column if not exists address text"));
    assert.ok(migration.includes("drop constraint if exists hr_emergency_contacts_address_length"));
    assert.ok(!/\bcreate function\b/i.test(migration), "functions use create or replace");
    assert.ok(!/^create table/im.test(migration));
  });

  test("the guard re-opens verification on a non-verifier's date change", () => {
    assert.match(migration, /new\.obtained_on is distinct from old\.obtained_on/);
    assert.match(migration, /old\.status = 'verified'\s+and new\.status = 'verified'/);
  });
});

/* ---------------------------- item 4 ------------------------------------ */

describe("item 4 — certificates copy matches the seat", () => {
  test("view-only seats read as view; managing seats keep manage", () => {
    assert.ok(!/manage/i.test(certificatesByStaffCopy(false).split(".")[0]));
    assert.match(certificatesByStaffCopy(false), /view their certificates/);
    assert.match(certificatesByStaffCopy(true), /view and manage/);
  });

  test("the page no longer hard-codes the manage promise or a 90-day window", () => {
    const page = readFileSync(
      new URL("../features/certificates/CertificateManager.tsx", import.meta.url),
      "utf8",
    );
    assert.ok(!page.includes("<p>Select a team member to view and manage their certificates.</p>"));
    assert.ok(page.includes("certificatesByStaffCopy(canManage)"));
    assert.ok(!page.includes("within 90 days"));
  });

  test("the expired-certificate notice does not tell a holder to upload", () => {
    const payload = certificateExpiredPayload({
      agencyId: AGENCY,
      userId: STAFF,
      certificateId: "cert-1",
      certName: "CPR",
    });
    assert.ok(!/upload/i.test(payload.body));
    assert.match(payload.body, /renewed certificate must be on file/);
  });
});
