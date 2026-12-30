/**
 * D50 (founder decision, 2026-12-10): the HR role's Activity feed is the FULL
 * agency feed — the same entries an administrator sees — consistent with D42
 * (HR keeps Admin-grade access). Word search (#445) over that feed returns
 * the administrator's result set. Every other role's scoping is unchanged.
 *
 * Enforcement is at the data layer: activityLogScope() (shared by both APIs'
 * listActivity / loadWorkspace) and, on hosted, the audit_select_hr_full
 * policy (20261210130000). pgTAP: supabase/tests/hr_full_activity_feed.sql.
 *
 * Run: node --import tsx --test src/data/hrFullActivityFeed.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import { defaultPermissions, PERMISSION_KEYS } from "./permissions";
import * as appTypes from "./types";
import type { SessionUser } from "./types";
import type { ConfigTaskInput } from "./ispConfiguration";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const ALL = { limit: 10_000 };

function task(title: string): ConfigTaskInput {
  return {
    section: "outcome", groupTitle: "Daily living", title, instructions: "",
    scaleKey: "yes_no_refused", frequency: "daily", measureTarget: "", checkSchedule: "", sourceItemId: null,
  };
}

/**
 * One local store with ISP configuration entries (written by a program
 * manager), and a way to read the feed as any role on that same store.
 */
async function agencyWithIspActivity() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  // Any seeded person served at a house will do.
  const individual = s.db.individuals.find((p) => p.siteId)!;
  const memberFor = (roleKey: string) =>
    s.db.memberships.find((m) => m.agencyId === individual.agencyId && (m.roleKey ?? m.role) === roleKey)!;
  const as = async (roleKey: string) => {
    await api.signOut();
    const username = s.db.profiles.find((p) => p.id === memberFor(roleKey).userId)!.username;
    await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
    return (await api.getSession())!;
  };

  await as("program_manager");
  const upload = await api.registerDocumentUpload({
    individualId: individual.id, siteId: individual.siteId, documentType: "pcsp", originalFilename: "pcsp-2026.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  const draftId = await api.openIspConfigurationDraft(upload.id);
  await api.saveIspConfigurationTasks(draftId, [task("Brush teeth"), task("Take evening walk")]);
  return { s, api, as };
}

const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

// ── Local API ───────────────────────────────────────────────────────────

test("D50: HR sees the agency-wide feed — the administrator's entries, ISP configuration entries included", async () => {
  const { s, api, as } = await agencyWithIspActivity();
  const admin = await as("administrator");
  const adminFeed = await api.listActivity(admin, ALL);
  const hr = await as("hr");
  const hrFeed = await api.listActivity(hr, ALL);

  assert.deepEqual(ids(hrFeed), ids(adminFeed), "HR's feed is exactly the administrator's feed");
  const isp = hrFeed.filter((a) => a.text.startsWith("isp configuration"));
  assert.ok(isp.length >= 2, "HR sees the isp.configuration_* entries");
  assert.ok(
    hrFeed.some((a) => {
      const row = s.db.audit.find((e) => e.id === a.id)!;
      return row.actorId !== hr.userId && !/^(timecard|timeclock|payroll|employee|candidate|binder)\./.test(row.action);
    }),
    "HR sees non-workforce entries written by others (the old slice hid them)",
  );
  // The default page read (latest entries) and the workspace snapshot agree too.
  assert.deepEqual(ids(await api.listActivity(hr)), ids(adminFeed).slice(0, 40));
  assert.deepEqual(ids((await api.loadWorkspace(hr)).activity), ids(await api.listActivity(hr)));
});

test("D50: HR's word search returns the administrator's result set for the same term", async () => {
  const { api, as } = await agencyWithIspActivity();
  const admin = await as("administrator");
  const terms = ["isp configuration", "ISP  Configuration", "evening walk", "timecard", "pcsp"];
  const adminHits = new Map<string, string[]>();
  for (const term of terms) adminHits.set(term, ids(await api.searchActivity(admin, term)));
  const hr = await as("hr");
  for (const term of terms) {
    assert.deepEqual(ids(await api.searchActivity(hr, term)), adminHits.get(term), `"${term}" matches for HR as for the administrator`);
  }
  assert.ok(adminHits.get("isp configuration")!.length >= 2, '"isp configuration" finds the configuration entries');
});

test("D50 is HR-only: a house manager's and a DSP's feeds keep their own scoping", async () => {
  const { s, api, as } = await agencyWithIspActivity();
  for (const roleKey of ["house_manager", "dsp"]) {
    const session = await as(roleKey);
    const own = s.db.audit
      .filter((e) => e.agencyId === session.agencyId && e.actorId === session.userId)
      .map((e) => e.id);
    const feed = await api.listActivity(session, ALL);
    assert.deepEqual(ids(feed).sort(), own.sort(), `${roleKey} reads only their own entries`);
    assert.equal(feed.filter((a) => a.text.startsWith("isp configuration")).length, 0, `${roleKey} sees no ISP configuration entries`);
    assert.deepEqual(await api.searchActivity(session, "isp configuration"), [], `${roleKey}'s search is unchanged`);
  }
});

// ── Hosted API (the client mirror of the audit_events policies) ─────────

type Row = Record<string, unknown>;
const AGENCY = "agency-1";

function fakeClient(rows: Row[]) {
  return {
    // T535: the search's name check (activity_search_names_person). These
    // terms name no person, so no withheld-entry exclusion is added.
    rpc: () => Promise.resolve({ data: false, error: null }),
    from: (table: string) => {
      assert.equal(table, "audit_events");
      let out = [...rows];
      let limit: number | null = null;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (col: string, v: unknown) => { out = out.filter((r) => r[col] === v); return b; },
        in: (col: string, vs: unknown[]) => { out = out.filter((r) => vs.includes(r[col])); return b; },
        or: (expr: string) => {
          // "action.ilike.%word%,detail.ilike.%word%" (words are letters/digits only).
          const clauses = expr.split(",").map((c) => {
            const [col, pattern] = c.split(".ilike.");
            return { col, needle: pattern.replace(/^%|%$/g, "").toLowerCase() };
          });
          out = out.filter((r) => clauses.some(({ col, needle }) => String(r[col] ?? "").toLowerCase().includes(needle)));
          return b;
        },
        order: () => b,
        limit: (n: number) => { limit = n; return b; },
        then: (resolve: (v: unknown) => void) => {
          const sorted = [...out].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
          resolve({ data: limit === null ? sorted : sorted.slice(0, limit), error: null });
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
}

function hostedSession(roleKey: string, permissions: Record<string, boolean>): SessionUser {
  return {
    userId: `user-${roleKey}`, email: `${roleKey}@example.invalid`, username: roleKey, fullName: "Test person",
    jobTitle: "", role: roleKey, roleKey, agencyId: AGENCY, agencyName: "Test Agency", agencyCode: "TEST01",
    siteId: null, mustChangePassword: false, expiresOn: null, permissions, platformAdmin: false, agencyStatus: "active",
  } as unknown as SessionUser;
}

function row(id: string, minute: number, action: string, detail: string): Row {
  return {
    id, agency_id: AGENCY, actor_id: "user-someone-else", action, detail, target_type: "x", target_id: null,
    created_at: new Date(Date.parse("2026-12-10T15:00:00Z") + minute * 60_000).toISOString(),
  };
}

/** What the audit_events policies return to an administrator (and, after D50, to HR). */
const AGENCY_ROWS: Row[] = [
  row("c1", 1, "isp.configuration_opened", 'Someone started ISP data for a person from "plan.pdf".'),
  row("c2", 2, "isp.configuration_edited", 'Someone saved 2 task(s) in the draft ISP data "Test ISP data".'),
  row("c3", 3, "isp.configuration_discarded", "Someone discarded the draft configuration of the ISP data for a person."),
  row("w1", 4, "timecard.approved", "Someone approved a timecard."),
  row("w2", 5, "timeclock.clock_in", "Someone clocked in."),
  row("p1", 6, "individual.photo_added", "Someone added a photo to a care record."),
  row("m1", 7, "member.password_reset", "Someone requested a password reset."),
];

test("D50 (hosted): HR's listActivity and search keep every row the policies return — the administrator's set", async () => {
  const api = new HostedApi(fakeClient(AGENCY_ROWS));
  const admin = hostedSession("administrator", defaultPermissions("administrator"));
  const hr = hostedSession("hr", defaultPermissions("hr"));
  assert.equal(hr.permissions["audit.read"], false, "HR still holds no audit.read (no new key, no Audit center)");

  const adminFeed = ids(await api.listActivity(admin));
  assert.deepEqual(ids(await api.listActivity(hr)), adminFeed);
  assert.ok(["c1", "c2", "c3"].every((id) => adminFeed.includes(id)), "ISP configuration entries included");
  for (const term of ["isp configuration", "care record", "timecard"]) {
    assert.deepEqual(ids(await api.searchActivity(hr, term)), ids(await api.searchActivity(admin, term)), `"${term}"`);
  }
  assert.deepEqual(ids(await api.searchActivity(hr, "isp configuration")).sort(), ["c1", "c2", "c3"]);
});

test("D50 is HR-only (hosted): a non-HR activity.read grantee still keeps only the workforce slice", async () => {
  const api = new HostedApi(fakeClient(AGENCY_ROWS));
  // A non-HR role whose only Activity access is activity.read (an agency's
  // customized house-manager copy, plus a per-person grant).
  const grantee = hostedSession("house_manager", {
    ...defaultPermissions("house_manager"), "audit.read": false, "individuals.view": false, "activity.read": true,
  });
  assert.deepEqual(ids(await api.listActivity(grantee)).sort(), ["w1", "w2"]);
  assert.deepEqual(await api.searchActivity(grantee, "isp configuration"), []);
  const hrWithout = hostedSession("hr", { ...defaultPermissions("hr"), "activity.read": false });
  assert.deepEqual(await api.listActivity(hrWithout), [], "HR without activity.read reads nothing here (unchanged)");
});

// ── The data-layer contract ─────────────────────────────────────────────

test("D50: the hosted read policy is HR-only, rides on activity.read, and adds no permission key", () => {
  const migration = readFileSync(
    new URL("../../supabase/migrations/20261210130000_hr_full_activity_feed.sql", import.meta.url),
    "utf8",
  );
  const sql = migration.replace(/--.*$/gm, "");
  assert.match(sql, /create policy audit_select_hr_full on public\.audit_events\s+for select to authenticated/);
  assert.match(sql, /private\.role_key_in\(agency_id, array\['hr'\]\)/);
  assert.match(sql, /private\.can_read_activity_log\(agency_id\)/);
  assert.match(sql, /private\.has_agency\(agency_id\)/);
  assert.doesNotMatch(sql, /role_permission_matrix|role_templates|agency_roles/, "no seed / template change");
  assert.ok(!(PERMISSION_KEYS as readonly string[]).some((k) => /hr\.activity|activity\.full/.test(k)), "no new permission key");
});
