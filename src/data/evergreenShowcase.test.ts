/**
 * The hosted Evergreen showcase layer, judged by the app's OWN rules: chart
 * readiness, binder, requirement roll-up and training gate
 * all run over the rows the seed would write.
 */
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { buildEvergreenShowcase, SHOWCASE_FRESH_DAYS, showcaseId, type ShowcaseInput, type ShowcaseRow } from "./evergreenShowcase";
import { createEvergreenSeed } from "./seed";
import { DEFAULT_CONSENT_TYPES } from "./consents";
import { rollupCompliance, type HrReadinessRequirement } from "./hr";
import { binderKeyMatches, isRequiredBinderItem, type BinderTemplateSection } from "./newHireBinder";
import { evaluateInRatioGate } from "../features/training/gate";
import { drillsForMonth, safetyComplete, type HomeSafetyReport } from "./monthlyChecks";
import { delegationStatusForObligation } from "./delegationStatus";
import { summarizePersonalCompliance } from "../features/personalCompliance/personalCompliance";
import { loadTodayTracking } from "../features/mobile/useTodayTracking";
import { SELF_PACED_ATTESTATION } from "../features/training/courseCatalog";

const NOW = new Date("2026-12-22T18:30:00.000Z"); // 12:30 p.m. Central
const TODAY = "2026-12-22";
const AGENCY = "00000000-0000-4000-8000-000000000001";
const pad = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Hosted staff ids differ from the fixture's: Alex is 207 there, Cameron 217. */
const USERS: Record<string, string> = {
  "sarah.mitchell": pad(201), "james.wilson": pad(202), "alex.morgan": pad(207), "taylor.reed": pad(208),
  "jordan.lee": pad(209), "casey.adams": pad(210), "cameron.price": pad(217),
};
const PEOPLE = [pad(101), pad(102), pad(103), pad(104)];
const input = (extra: Partial<ShowcaseInput> = {}): ShowcaseInput => ({ now: NOW, users: USERS, existing: {}, ...extra });
// The walkthrough fixture reads the clock, so the tests hold it still.
mock.timers.enable({ apis: ["Date"], now: NOW });
const built = buildEvergreenShowcase(input());
const rowsOf = (table: string, from = built): ShowcaseRow[] =>
  from.writes.filter((write) => write.table === table).flatMap((write) => write.rows);
const centralOf = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(iso)).replace(", ", " ");

describe("Evergreen showcase: identity and scope", () => {
  it("writes only the Evergreen agency, with uuid ids and hosted staff ids", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const known = new Set(Object.values(USERS));
    for (const write of built.writes) {
      for (const row of write.rows) {
        if ("agency_id" in row) assert.equal(row.agency_id, AGENCY, write.table);
        if ("id" in row) assert.match(String(row.id), uuid, write.table);
        for (const key of ["user_id", "staff_id", "staff_user_id", "marked_by", "created_by", "owner_user_id", "recorded_by"]) {
          if (row[key]) assert.ok(known.has(String(row[key])), `${write.table}.${key} ${row[key]}`);
        }
      }
    }
  });

  it("sends no empty text where the database expects an id, a date or a time", () => {
    for (const write of built.writes) for (const row of write.rows) for (const [key, value] of Object.entries(row)) {
      if (/(^id|_id|_by|_at|_on|_date)$/.test(key)) assert.notEqual(value, "", `${write.table}.${key}`);
    }
  });

  it("never links an appointment to a consultation form the hosted seed does not write", () => {
    // The local demo links a visit to its signed follow-up form, but hosted
    // seeding writes no appointment_consultations rows; a link would be
    // refused by the appointments_follow_up_link trigger.
    const forms = new Set(rowsOf("appointment_consultations").map((row) => row.id));
    for (const row of rowsOf("appointments")) {
      const link = row.follow_up_for_form_id;
      if (link != null) assert.ok(forms.has(link), `appointment ${String(row.id)} links to a form that is not written`);
    }
  });

  it("is repeatable: the same moment gives the same ids", () => {
    assert.deepEqual(buildEvergreenShowcase(input()), built);
    assert.equal(showcaseId("x"), showcaseId("x"));
  });

  it("reuses the row already on file instead of adding a second one", () => {
    const again = buildEvergreenShowcase(input({ existing: { clinical_renewals: [{ id: pad(9001), individual_id: PEOPLE[0], kind: "vision", next_due_on: "2027-06-01", file_id: null }] } }));
    const vision = rowsOf("clinical_renewals", again).filter((row) => row.individual_id === PEOPLE[0] && row.kind === "vision");
    assert.deepEqual(vision.map((row) => row.id), [pad(9001)]);
  });

  it("never touches a staff seat it was not given", () => {
    const seat = pad(9999);
    const again = buildEvergreenShowcase(input({ existing: { training_checklists: [{ id: pad(9002), individual_id: PEOPLE[0], staff_user_id: seat, items: [] }] } }));
    assert.ok(!JSON.stringify(again.writes).includes(seat));
    assert.ok(!JSON.stringify(again.writes).includes(pad(9002)));
  });

  it("leaves the browser demo's intentional gaps alone", () => {
    const db = createEvergreenSeed();
    assert.ok(db.ispPrograms.some((program) => program.status === "draft"));
  });
});

describe("Evergreen showcase: a later run", () => {
  /** The rows on file after a run, by the writer's own rules: insert keeps, upsert replaces, update patches. */
  const apply = (file: Map<string, Map<string, ShowcaseRow>>, from: typeof built) => {
    for (const { table, mode, conflict, rows } of [...from.writes, ...from.asNurse]) {
      const held = file.get(table) ?? file.set(table, new Map()).get(table)!;
      for (const row of rows) {
        const same = [...held.values()].find((old) => old.id === row.id && row.id) ?? [...held.values()].find((old) => mode !== "update" && conflict.split(",").every((column) => old[column] === row[column]));
        if (mode === "insert" && same) continue;
        const next = mode === "insert" || !same ? row : { ...same, ...row };
        held.set(String(next.id ?? conflict.split(",").map((column) => next[column]).join("|")), next);
      }
    }
    return file;
  };
  for (const days of [1, 60, SHOWCASE_FRESH_DAYS]) {
    it(`leaves nothing lapsed and nothing duplicated when run again ${days} days later`, () => {
      const file = apply(new Map(), built);
      const later = new Date(NOW.getTime() + days * 86_400_000);
      mock.timers.setTime(later.getTime());
      const again = buildEvergreenShowcase(input({ now: later, existing: Object.fromEntries([...file].map(([table, rows]) => [table, [...rows.values()]])) }));
      mock.timers.setTime(NOW.getTime());
      apply(file, again);
      const on = later.toISOString().slice(0, 10);
      const rows = (table: string) => [...file.get(table)!.values()];
      for (const [table, column] of [["clinical_renewals", "next_due_on"], ["medication_orders", "end_review_date"], ["staff_certificates", "expires_on"], ["individual_health_screenings", "due_on"]] as const) {
        assert.ok(rows(table).length && rows(table).every((row) => String(row[column]) > on), `${table}.${column}`);
      }
      const done = new Set(rows("training_course_completions").map((row) => `${row.course_id}|${row.user_id}`));
      assert.ok(rows("training_course_assignments").every((row) => done.has(`${row.course_id}|${row.user_id}`) || String(row.due_on) > on), "course due dates");
      assert.ok(rows("training_signoffs").every((row) => !row.next_due_on || String(row.next_due_on) > on), "annual training");
      assert.ok(rows("individual_consents").every((row) => String((row.details as ShowcaseRow).reviewOn) > on), "consents");
      // The date on a chart and the date printed on its evidence stay the same date.
      const printed = new Map([...built.files, ...again.files].map((item) => [item.path, item.pdf?.lines.join(" ") ?? ""]));
      for (const row of rows("clinical_renewals")) {
        const evidence = rows("chart_files").find((item) => item.id === row.file_id)!;
        assert.match(printed.get(String(evidence.storage_path))!, new RegExp(`Next due: ${row.next_due_on}`));
      }
      for (const [table, key] of [["clinical_renewals", ["individual_id", "kind"]], ["training_course_assignments", ["course_id", "user_id"]], ["med_dose_marks", ["medication_id", "dose_date", "dose_time"]], ["hr_shifts", ["site_id", "starts_at"]], ["hm_weekly_checklists", ["site_id", "week_of"]], ["emergency_drills", ["site_id", "month_key", "drill_type"]]] as const) {
        const names = rows(table).map((row) => key.map((column) => row[column]).join("|"));
        assert.equal(new Set(names).size, names.length, table);
      }
    });
  }
});

describe("Evergreen showcase: medication administration", () => {
  // Written in two steps, because orders and medications point at each other.
  const links = new Map(built.writes.filter((write) => write.table === "medications" && write.mode === "update").flatMap((write) => write.rows).map((row) => [row.id, row]));
  const meds: ShowcaseRow[] = built.writes.filter((write) => write.table === "medications" && write.mode === "upsert").flatMap((write) => write.rows).map((row) => ({ ...row, ...links.get(row.id) }));
  const orders = rowsOf("medication_orders");
  const marks = rowsOf("med_dose_marks");
  const inventory = rowsOf("med_inventory");

  it("gives every medication an active order with a script on the chart", () => {
    const scripts = new Map(rowsOf("chart_files").filter((file) => file.kind === "prescription").map((file) => [file.id, file]));
    assert.ok(meds.length >= 10);
    for (const med of meds) {
      const order = orders.find((row) => row.medication_id === med.id);
      assert.equal(order?.status, "active", String(med.name));
      assert.equal(scripts.get(order!.prescription_file_id as string)?.individual_id, med.individual_id);
      assert.equal(med.source_order_id, order!.id);
    }
  });

  it("signs every dose already due but one, in Central time, and leaves later ones scheduled", () => {
    const sertraline = meds.find((med) => med.name === "Sertraline")!.id;
    assert.ok(!marks.some((mark) => mark.medication_id === sertraline && mark.dose_date === TODAY), "this morning's Sertraline is the open one");
    for (const row of inventory) {
      for (const time of row.dose_times as string[]) {
        if (row.medication_id === sertraline) continue;
        const today = marks.filter((mark) => mark.medication_id === row.medication_id && mark.dose_date === TODAY && mark.dose_time === time);
        assert.equal(today.length, time <= "12:30" ? 1 : 0, `${time}`);
        const past = marks.filter((mark) => mark.medication_id === row.medication_id && String(mark.dose_date) < TODAY && mark.dose_time === time);
        assert.equal(past.length, 35);
      }
    }
    for (const mark of marks) {
      assert.ok(mark.marked_by_name);
      const at = centralOf(String(mark.marked_at));
      assert.equal(at.slice(0, 10), mark.dose_date);
      assert.ok(at.slice(11) >= String(mark.dose_time), at);
      assert.ok(Date.parse(String(mark.marked_at)) <= NOW.getTime());
      assert.notEqual(mark.status, "missed");
    }
  });

  it("counts the open dose as still in the bottle", () => {
    const left = (name: string) => Number(meds.find((med) => med.name === name)!.remaining_pills);
    assert.deepEqual([left("Sertraline"), left("Omeprazole")], [45, 44]);
  });

  it("keeps supply above the reorder line", () => {
    for (const row of inventory) {
      const med = meds.find((item) => item.id === row.medication_id)!;
      assert.ok(Number(med.remaining_pills) / Number(med.pills_per_day) > Number(row.low_threshold_days) + 7);
    }
  });
});

describe("Evergreen showcase: charts", () => {
  it("fills every face-sheet field for all four people", () => {
    const profiles = rowsOf("individual_profiles");
    assert.deepEqual(profiles.map((row) => row.individual_id).sort(), PEOPLE);
    for (const row of profiles) {
      const profile = row.profile as Record<string, unknown>;
      for (const key of ["legalName", "goesBy", "dmhId", "diagnosis", "waiver", "address", "phone", "language", "implementationStart", "implementationEnd", "serviceCoordinator", "sex", "medicaidStatus", "specializedDiet", "specializedMedical", "behaviorSupports", "dailyActivities", "visitHours", "enrolledOn", "medicaidNumber", "fundingSource", "mobility", "communication", "risks"]) {
        assert.ok(String(profile[key] ?? "").trim(), `${profile.legalName}: ${key}`);
      }
      assert.ok((profile.guardians as unknown[]).length && (profile.allergies as unknown[]).length);
      assert.ok((profile.providerContacts as { role: string }[]).some((contact) => contact.role === "PCP"));
      assert.ok(String(profile.implementationEnd) > "2027-03-22", "plan is not about to lapse");
    }
  });

  it("has a photo, five current annuals with evidence, orders, plan items and consents for each person", () => {
    const uploads = new Set(built.files.map((file) => `${file.bucket}/${file.path}`));
    for (const person of PEOPLE) {
      const mine = (table: string) => rowsOf(table).filter((row) => row.individual_id === person);
      const [photo] = mine("individual_photos");
      assert.ok(uploads.has(`individual-photos/${photo.storage_path}`));
      const renewals = mine("clinical_renewals");
      assert.deepEqual(renewals.map((row) => row.kind).sort(), ["annual_physical", "dental", "flu_shot", "physician_orders", "vision"]);
      for (const row of renewals) {
        assert.ok(String(row.last_uploaded_on) <= TODAY && String(row.next_due_on) > "2027-01-22");
        assert.ok(rowsOf("chart_files").some((file) => file.id === row.file_id && uploads.has(`care-plan-docs/${file.storage_path}`)));
      }
      assert.ok(mine("individual_physician_orders").length >= 3);
      const [upload] = mine("document_uploads");
      assert.equal(upload.status, "activated");
      const extraction = rowsOf("document_extractions").find((row) => row.upload_id === upload.id)!;
      const items = rowsOf("document_trackable_items").filter((row) => row.extraction_id === extraction.id);
      const kinds = new Set(items.map((row) => row.item_type));
      for (const kind of ["isp_goal", "diagnosis", "allergy", "medication", "provider", "diet_order", "behavior_support", "physician_order", "training_requirement"]) assert.ok(kinds.has(kind), kind);
      assert.ok(items.every((row) => row.status === "activated"));
      const consented = new Set(mine("individual_consents").map((row) => row.type_id));
      for (const type of DEFAULT_CONSENT_TYPES.filter((row) => row.required)) assert.ok(consented.has(type.id), type.id);
      assert.ok(mine("rights_packets").some((row) => row.signed_at));
      assert.ok(mine("obligations").some((row) => row.kind === "pcsp" && row.enabled));
      assert.ok(mine("individual_care_plans").some((row) => row.status === "active"));
      assert.ok(mine("isp_programs").every((row) => row.status === "approved"));
      assert.ok(mine("shift_notes").length >= 14);
    }
    const signed = rowsOf("obligation_signatures");
    assert.ok(signed.length && signed.every((row) => row.signed_at));
  });

  it("records nothing with a future date", () => {
    for (const [table, key] of [["health_track_entries", "occurred_on"], ["house_card_entries", "entry_date"], ["personal_spending_entries", "entry_date"], ["shift_notes", "note_date"], ["mileage_trips", "trip_date"], ["menu_entries", "entry_date"], ["emergency_drills", "date"]] as const) {
      assert.ok(rowsOf(table).length, table);
      for (const row of rowsOf(table)) if (row[key]) assert.ok(String(row[key]) <= TODAY, `${table} ${row[key]}`);
    }
  });
});

describe("Evergreen showcase: gaps found on the hosted screens", () => {
  it("has every delegation in effect, with each named staff member signed", () => {
    const rows = rowsOf("obligations").filter((row) => row.kind === "delegation");
    assert.equal(rows.length, 4);
    for (const row of rows) {
      assert.ok(row.delegation_form, "without a form the hosted column defaults to an unsigned one");
      const item = { enabled: true, expiresOn: null, discontinuedAt: null, rnSignedAt: row.rn_signed_at, delegationForm: row.delegation_form } as unknown as Parameters<typeof delegationStatusForObligation>[0];
      assert.equal(delegationStatusForObligation(item, { today: TODAY }), "active", String(row.title));
    }
  });
  it("shows no person with an empty consent, immunization, life event or behavior plan", () => {
    for (const id of PEOPLE) {
      const mine = (table: string) => rowsOf(table).filter((row) => row.individual_id === id);
      for (const type of DEFAULT_CONSENT_TYPES) assert.equal(mine("individual_consents").filter((row) => row.type_id === type.id).length, 1, type.id);
      for (const kind of ["immunization", "vitals", "lab"]) assert.ok(mine("health_track_entries").some((row) => row.kind === kind), kind);
      assert.ok(mine("adaptive_equipment").length > 0, "equipment");
      assert.ok(mine("life_events").length > 0 && mine("behavior_plans").length === 1);
      // One person's note at each home is not due until the day shift ends.
      assert.equal(mine("shift_notes").some((row) => row.note_date === TODAY), id !== PEOPLE[1] && id !== PEOPLE[2]);
    }
  });
  it("has the administrator's signature on every plan item at both homes", () => {
    const signed = new Set(rowsOf("obligation_signatures").filter((row) => row.user_id === USERS["sarah.mitchell"]).map((row) => row.obligation_id));
    assert.ok(rowsOf("obligations").every((row) => signed.has(row.id)));
  });
  it("completes the staff file of an extra Evergreen seat without scheduling it or assigning it courses", () => {
    const seat = { id: pad(9300), name: "QA Example" };
    const more = buildEvergreenShowcase(input({ others: [seat] }));
    for (const table of ["staff_certificates", "hr_document_acks", "hr_binders", "hr_binder_documents", "hr_emergency_contacts", "training_requirements", "training_signoffs", "training_countersignatures"]) {
      assert.ok(rowsOf(table, more).some((row) => [row.user_id, row.staff_id, row.signed_by_user_id].includes(seat.id)), table);
    }
    for (const table of ["hr_shifts", "training_course_assignments", "med_dose_marks"]) assert.equal(rowsOf(table, more).length, rowsOf(table).length, table);
  });
});

describe("Evergreen showcase: signed in as staff", () => {
  it("leaves the Cedar nurse one reconciliation per Cedar person to sign, every medication continued, unless already signed", () => {
    const [open, lines, signed] = built.asNurse;
    assert.deepEqual([open.mode, lines.mode, signed.mode], ["insert", "insert", "update"]);
    assert.deepEqual(open.rows.map((row) => row.individual_id), PEOPLE.slice(0, 2));
    assert.equal(lines.rows.length, 5);
    assert.ok(signed.rows.every((row) => row.status === "completed" && row.signed_off_by === USERS["cameron.price"]));
    const again = buildEvergreenShowcase(input({ existing: { medication_reconciliations: open.rows.map((row) => ({ id: row.id, status: "completed" })) } }));
    assert.deepEqual(again.asNurse, []);
  });
});

describe("Evergreen showcase: schedule", () => {
  it("has a recurring plan that matches the published week, and retires the old demo patterns", () => {
    const old = { id: pad(9400), notes: "DEMO SEED — fictional house staffing pattern" };
    const own = { id: pad(9401), notes: "Entered by a manager" };
    const again = buildEvergreenShowcase(input({ existing: { hr_staffing_patterns: [old, own] } }));
    const rows = rowsOf("hr_staffing_patterns", again);
    assert.deepEqual(rows.filter((row) => row.active === false).map((row) => row.id), [old.id]);
    const slot = (site: unknown, staff: unknown, weekday: number, start: unknown) => `${site}|${staff}|${weekday}|${start}`;
    const plan = rows.filter((row) => row.active).flatMap((row) => (row.days as number[]).map((weekday) => slot(row.site_id, row.staff_id, weekday, (row.windows as { start: string }[])[0].start)));
    const week = rowsOf("hr_shifts").slice().filter((row) => centralOf(String(row.starts_at)).slice(0, 10) < "2026-12-27")
      .map((row) => slot(row.site_id, row.staff_id, new Date(`${centralOf(String(row.starts_at)).slice(0, 10)}T12:00:00Z`).getUTCDay(), centralOf(String(row.starts_at)).slice(11)));
    assert.deepEqual(plan.sort(), week.sort());
  });
  const shifts = rowsOf("hr_shifts");
  it("publishes day and evening cover at both homes for this week and the next three", () => {
    for (const site of [pad(11), pad(12)]) {
      for (let day = 0; day < 28; day += 1) {
        const date = new Date(Date.parse("2026-12-20T12:00:00Z") + day * 86_400_000).toISOString().slice(0, 10);
        const starts = shifts.filter((row) => row.site_id === site && centralOf(String(row.starts_at)).startsWith(date)).map((row) => centralOf(String(row.starts_at)).slice(11));
        assert.deepEqual(starts.sort(), ["07:00", "15:00"], `${site} ${date}`);
      }
    }
    assert.ok(shifts.every((row) => row.status === "published" && row.staff_id));
  });
  it("never double-books a person or passes 40 hours a week", () => {
    for (const id of Object.values(USERS)) {
      const mine = shifts.filter((row) => row.staff_id === id).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
      mine.slice(1).forEach((row, i) => assert.ok(String(row.starts_at) >= String(mine[i].ends_at)));
      assert.ok(mine.length <= 20, `${id}: ${mine.length}`);
    }
  });
});

describe("Evergreen showcase: staff compliance and training", () => {
  it("keeps each person's readiness requirements and binder complete", () => {
    const requirements = rowsOf("hr_readiness_requirements").map((row) => ({
      id: row.id, agencyId: row.agency_id, key: row.key, label: row.label, kind: row.kind, dueEveryDays: row.due_every_days,
      requiredRoleKeys: row.required_role_keys, active: row.active, dmhRequirementId: row.dmh_requirement_id, dmhRecordKeys: row.dmh_record_keys,
    })) as unknown as HrReadinessRequirement[];
    assert.ok(requirements.length >= 5);
    const titles = new Map(rowsOf("hr_documents").map((row) => [row.id, String(row.title)]));
    const roles: Record<string, string> = { "sarah.mitchell": "administrator", "james.wilson": "house_manager", "cameron.price": "nurse" };
    for (const [username, id] of Object.entries(USERS)) {
      const mine = (table: string, key = "staff_id") => rowsOf(table).filter((row) => row[key] === id);
      const certs = mine("staff_certificates", "user_id");
      for (const kind of ["CPI", "PBS"]) assert.ok(certs.some((row) => row.cert_name === kind), `${username}: ${kind}`);
      const acks = mine("hr_document_acks").map((row) => ({ docKey: titles.get(row.doc_id as string)!, ackedAt: String(row.acked_at) }));
      const lines = mine("training_requirements", "user_id");
      const signoffs = new Map(rowsOf("training_signoffs").map((row) => [row.requirement_id, row]));
      const results = rollupCompliance(id, roles[username] ?? "dsp", requirements, {
        certs: certs.map((row) => ({ key: String(row.cert_name), name: String(row.cert_name), expiresOn: String(row.expires_on) })),
        trainings: lines.map((row) => ({ key: String(row.topic_id), label: String(row.topic_id), completedOn: String(signoffs.get(row.id)!.signed_on), nextDueOn: (signoffs.get(row.id)!.next_due_on as string) ?? null })),
        delegations: [], docAcks: acks,
      }, NOW.toISOString());
      assert.deepEqual(results.filter((row) => row.status === "missing_or_expired").map((row) => row.requirement.label), [], username);
      // The phone's "My compliance" donut: still cleared, with one thing to renew, so it never reads 100%.
      const mineNow = summarizePersonalCompliance(results);
      assert.equal(mineNow.dueSoon, 1, `${username}: one certificate to renew soon`);
      assert.ok(mineNow.percentCurrent > 0 && mineNow.percentCurrent < 100, `${username}: ${mineNow.percentCurrent}%`);

      const [binder] = mine("hr_binders");
      const wallet = new Set(mine("hr_binder_documents").filter((row) => row.status === "verified").map((row) => row.item_key));
      for (const item of (binder.sections as BinderTemplateSection[]).flatMap((section) => section.items).filter(isRequiredBinderItem)) {
        const satisfied =
          item.kind === "document" ? wallet.has(item.key)
          : item.kind === "certificate" ? certs.some((row) => binderKeyMatches(item.matchKeys, String(row.cert_name)))
          : item.kind === "acknowledgment" ? acks.some((row) => binderKeyMatches(item.matchKeys, row.docKey))
          : item.kind === "profile" ? mine("hr_emergency_contacts").length === 1
          : true;
        assert.ok(satisfied, `${username}: ${item.label}`);
      }
    }
  });

  it("clears every listed staff member through the real in-ratio gate", () => {
    const signoffs = new Map(rowsOf("training_signoffs").map((row) => [row.requirement_id, row]));
    for (const [username, id] of Object.entries(USERS)) {
      const lines = rowsOf("training_requirements").filter((row) => row.user_id === id);
      const counter = rowsOf("training_countersignatures").filter((row) => row.user_id === id);
      const sites = new Set(lines.map((row) => row.site_id));
      assert.equal(counter.length, sites.size);
      const gate = evaluateInRatioGate({
        signoffs: lines.map((row) => ({ hoursTotal: Number(signoffs.get(row.id)!.hours_total), hoursWithHm: Number(signoffs.get(row.id)!.hours_with_hm), na: false })),
        requiredTotal: lines.length, completeCount: lines.filter((row) => row.status === "complete").length, pendingCount: 0, overdueCount: 0,
        staffCountersigned: counter.every((row) => row.staff_signed_at), hmCountersigned: counter.every((row) => row.hm_signed_at),
        sessionHours: { hoursTotal: 0, hoursWithHm: 0 }, courseHours: { hoursTotal: 0, hoursWithHm: 0 },
      });
      assert.ok(gate.cleared, `${username}: ${gate.reasons.join("; ")}`);
      assert.ok(gate.hoursTotal >= 20 && gate.hoursWithHm >= 8);
      assert.ok(counter.every((row) => row.hm_signature_name !== row.staff_signature_name), "nobody countersigns their own sheet");
    }
  });

  it("signs only the training lines still open on file", () => {
    const line = { id: pad(9101), user_id: USERS["sarah.mitchell"], topic_id: "chk-1-01", site_id: pad(11), individual_id: null, status: "pending" };
    const again = buildEvergreenShowcase(input({ existing: { training_requirements: [line] } }));
    // Not inserted again: a new line reopens that person's signed sheet.
    const mine = (from = built) => rowsOf("training_requirements", from).filter((row) => row.user_id === line.user_id && row.topic_id === "chk-1-01" && !row.individual_id);
    assert.deepEqual([mine().length, mine(again).length], [1, 0]);
    assert.ok(rowsOf("training_signoffs", again).some((row) => row.requirement_id === line.id));
  });

  it("offers a published catalog with completed and still-assigned courses", () => {
    const courses = rowsOf("training_courses");
    const done = rowsOf("training_course_completions");
    const assigned = rowsOf("training_course_assignments");
    assert.ok(courses.length >= 8 && courses.every((row) => row.status === "published" && Number(row.credit_hours) * 4 % 1 === 0));
    assert.ok(done.length > assigned.length / 2 && done.length < assigned.length);
    const course = new Map(courses.map((row) => [row.id, row]));
    for (const row of done) {
      assert.ok(String(row.completed_on) <= TODAY);
      if (course.get(row.course_id)!.delivery_type === "self_paced") assert.equal(row.attestation, SELF_PACED_ATTESTATION);
      else assert.ok(row.trainer_user_id && row.trainer_user_id !== row.user_id);
    }
    assert.ok(assigned.filter((row) => !done.some((item) => item.course_id === row.course_id && item.user_id === row.user_id)).every((row) => String(row.due_on) > TODAY));
  });
});

describe("Evergreen showcase: agency records", () => {
  it("is healthy but not perfect: three late, two in review, the rest in place, no duplicate titles", () => {
    const rows = rowsOf("requirement_definitions");
    assert.ok(rows.length >= 25);
    const late = rows.filter((row) => row.status === "overdue");
    assert.deepEqual(late.map((row) => row.title).sort(), ["Check gait belt", "Check shower chair", "Review annual plan meeting notes"]);
    assert.ok(late.every((row) => String(row.due_on) < TODAY && !row.completed_at));
    assert.equal(rows.filter((row) => row.status === "pending_review").length, 2);
    assert.ok(rows.filter((row) => row.status !== "overdue").every((row) => String(row.due_on) > TODAY));
    assert.ok(rows.filter((row) => row.status === "compliant").length / rows.length >= 0.7);
    const names = rows.map((row) => `${row.title}|${row.individual_id}|${row.site_id}`);
    assert.equal(new Set(names).size, names.length);
    assert.ok(rows.filter((row) => row.status === "due_soon").length <= 3);
  });
  it("closes a past requirement on file that is not in the list", () => {
    const again = buildEvergreenShowcase(input({ existing: { requirement_definitions: [{ id: pad(9201), status: "overdue", due_on: "2026-09-08" }] } }));
    const row = rowsOf("requirement_definitions", again).find((item) => item.id === pad(9201))!;
    assert.equal(row.status, "compliant");
    assert.ok(String(row.due_on) > TODAY);
  });
  it("completes drills, home safety, weekly checklists and a QA audit at both homes, but for the gaps on purpose", () => {
    const missed = new Set([`${pad(11)} 2026-11 severe_weather`, `${pad(12)} 2026-10 tornado`]);
    for (const site of [pad(11), pad(12)]) {
      for (const month of ["2026-09", "2026-10", "2026-11", "2026-12"]) {
        const drills = rowsOf("emergency_drills").filter((row) => row.site_id === site && row.month_key === month);
        for (const type of drillsForMonth(month)) assert.equal(drills.some((row) => row.drill_type === type && row.date), !missed.has(`${site} ${month} ${type}`), `${month} ${type}`);
        const dates = drills.flatMap((row) => row.date ?? []);
        assert.equal(new Set(dates).size, dates.length, "one drill a day");
        const safety = rowsOf("home_safety_reports").find((row) => row.site_id === site && row.month_key === month)!;
        assert.ok(safetyComplete({ lines: safety.lines } as HomeSafetyReport));
      }
      const lists = rowsOf("hm_weekly_checklists").filter((row) => row.site_id === site);
      const inHand = lists.filter((row) => row.status === "open");
      assert.deepEqual(inHand.map((row) => row.week_of), ["2026-12-20"], "only this week's is still being filled in");
      const open = lists.filter((row) => row.status === "overdue");
      assert.ok(lists.length >= 8 && lists.every((row) => row.status !== "submitted" || row.submitted_at));
      assert.equal(open.length, site === pad(11) ? 2 : 3);
      assert.ok(lists.every((row) => row.due_at && (!row.submitted_at || String(row.submitted_at) <= String(row.due_at))), "handed in by its due time");
      assert.ok(open.every((row) => row.status === "overdue" && !row.submitted_at && !row.attestation));
      assert.ok(rowsOf("qa_audits").some((row) => row.site_id === site && row.status === "finalized"));
      assert.ok(rowsOf("site_reviews").some((row) => row.site_id === site && row.reviewed_on));
    }
    assert.ok(rowsOf("ger_reports").every((row) => row.resolution_status === "resolved"));
  });
  it("leaves the newest equipment check open for the two late equipment requirements, and one finding on Willow's review", () => {
    const names = new Map(rowsOf("adaptive_equipment").map((row) => [row.id, `${row.name} ${row.individual_id}`]));
    const open = rowsOf("equipment_month_logs").filter((row) => !row.checked_on);
    assert.deepEqual(open.map((row) => `${row.month_key} ${names.get(row.equipment_id)}`).sort(), [`2026-12 Gait belt ${PEOPLE[1]}`, `2026-12 Shower chair ${PEOPLE[3]}`]);
    const findings = rowsOf("site_reviews").flatMap((row) => (row.lines as { id: string; status: string }[]).filter((line) => line.status === "unsatisfactory").map((line) => `${row.site_id} ${line.id}`));
    assert.deepEqual(findings, [`${pad(12)} ext-grounds`]);
  });
  it("submits an old checklist left open on file", () => {
    const again = buildEvergreenShowcase(input({ existing: { hm_weekly_checklists: [{ id: pad(9301), site_id: pad(12), week_of: "2026-09-13", status: "overdue" }] } }));
    assert.equal(rowsOf("hm_weekly_checklists", again).find((row) => row.id === pad(9301))?.status, "submitted");
  });
  it("still holds just after midnight on the first of a month", () => {
    const first = new Date("2027-01-01T06:20:00.000Z");
    mock.timers.setTime(first.getTime());
    const early = buildEvergreenShowcase(input({ now: first }));
    mock.timers.setTime(NOW.getTime());
    for (const row of rowsOf("emergency_drills", early)) if (row.date) assert.ok(String(row.date) <= "2027-01-01");
    assert.ok(rowsOf("med_dose_marks", early).every((row) => row.dose_date !== "2027-01-01"));
  });
});

describe("Evergreen showcase: the one slip", () => {
  const run = (iso: string, existing: ShowcaseInput["existing"] = {}) => {
    mock.timers.setTime(Date.parse(iso));
    const out = buildEvergreenShowcase(input({ now: new Date(iso), existing }));
    mock.timers.setTime(NOW.getTime());
    return out;
  };
  const shiftsOf = (from: typeof built) => rowsOf("hr_shifts", from).map((row) => ({ ...row, from: centralOf(String(row.starts_at)) }) as ShowcaseRow & { from: string });
  const LABEL: Record<string, string> = { "07:00": "7a–3p", "15:00": "3p–11p" };
  /** Every published shift already over, and the people it has no note for. */
  const unwritten = (from: typeof built, iso: string) => shiftsOf(from).filter((row) => String(row.ends_at) <= new Date(iso).toISOString()).flatMap((shift) => {
    const people = shift.site_id === pad(11) ? PEOPLE.slice(0, 2) : PEOPLE.slice(2);
    return people.filter((id) => !rowsOf("shift_notes", from).some((note) => note.individual_id === id && note.staff_user_id === shift.staff_id && note.note_date === shift.from.slice(0, 10) && note.shift === LABEL[shift.from.slice(11)]))
      .map((id) => `${shift.from} ${Object.keys(USERS).find((name) => USERS[name] === shift.staff_id)} ${id.slice(-3)}`);
  });

  for (const [when, iso, expected] of [
    ["a Tuesday at noon", "2026-12-22T18:30:00.000Z", ["2026-12-21 07:00 alex.morgan 102"]],
    ["a Saturday afternoon", "2026-12-26T20:00:00.000Z", ["2026-12-25 07:00 alex.morgan 102"]],
    ["a Sunday, when the week has just turned", "2026-12-27T18:00:00.000Z", ["2026-12-26 15:00 taylor.reed 102"]],
    ["a Monday before the morning doses", "2026-12-28T13:30:00.000Z", ["2026-12-27 15:00 taylor.reed 102"]],
  ] as const) {
    it(`is one Shift note, owed by a named DSP: ${when}`, () => assert.deepEqual(unwritten(run(iso), iso), expected));
  }

  it("falls back to the last unsigned dose until this morning's is overdue, and never signs this morning's", () => {
    const sertraline = rowsOf("medications").find((row) => row.name === "Sertraline")!.id;
    const signed = (from: typeof built) => new Set(rowsOf("med_dose_marks", from).filter((row) => row.medication_id === sertraline).map((row) => row.dose_date));
    const early = signed(run("2026-12-22T14:30:00.000Z")); // 8:30 a.m.
    assert.deepEqual([early.has("2026-12-22"), early.has("2026-12-21"), early.has("2026-12-18")], [false, false, true]);
    const later = signed(run("2026-12-22T15:30:00.000Z")); // 9:30 a.m.
    assert.deepEqual([later.has("2026-12-22"), later.has("2026-12-21")], [false, true]);
  });

  it("takes back a note an earlier run wrote for that shift, and restores it once the slip has moved on", () => {
    const note = rowsOf("shift_notes", run("2026-12-22T22:00:00.000Z")).find((row) => row.note_date === "2026-12-22" && row.individual_id === PEOPLE[1] && row.staff_user_id === USERS["alex.morgan"])!;
    const change = (iso: string, deleted_at: string | null) => run(iso, { shift_notes: [{ id: note.id, deleted_at }] }).writes.filter((write) => write.table === "shift_notes" && write.mode === "update").flatMap((write) => write.rows);
    assert.deepEqual(change("2026-12-23T18:00:00.000Z", null).map((row) => [row.id, Boolean(row.deleted_at)]), [[note.id, true]]);
    assert.deepEqual(change("2026-12-23T18:00:00.000Z", "2026-12-23T17:00:00Z"), []);
    assert.deepEqual(change("2026-12-24T18:00:00.000Z", "2026-12-23T17:00:00Z"), [{ id: note.id, deleted_at: null }]);
  });

  it("asks the DSP the app asks for the overnight note, a tester seat included", () => {
    const seat = { id: pad(9300), name: "Aaron Tester", dspSite: pad(11) };
    const night = (from: typeof built) => new Set(rowsOf("shift_notes", from).filter((row) => row.shift === "11p–7a" && [PEOPLE[0], PEOPLE[1]].includes(String(row.individual_id)) && row.note_date === "2026-12-21").map((row) => row.staff_user_id));
    assert.deepEqual([...night(built)], [USERS["alex.morgan"]]);
    assert.deepEqual([...night(buildEvergreenShowcase(input({ others: [seat] })))], [USERS["taylor.reed"]]);
  });

  it("never leaves out the fire or medical drill, in any month", () => {
    for (let month = 0; month < 12; month += 1) {
      const from = run(new Date(Date.UTC(2027, month, 20, 18)).toISOString());
      const open = rowsOf("emergency_drills", from).filter((row) => !row.date);
      assert.equal(open.length, 2, `month ${month + 1}`);
      assert.ok(open.every((row) => !["fire", "medical_emergency"].includes(String(row.drill_type))));
    }
  });
});

describe("Evergreen showcase: Today's tracking on the phone's Home", () => {
  /** The app's own Home loader, reading the seeded rows. */
  const builtAt = new Map<string, typeof built>();
  const homeAt = async (iso: string, site: string, roleKey: string, canChecklist: boolean) => {
    mock.timers.setTime(Date.parse(iso));
    try {
      const from = builtAt.get(iso) ?? buildEvergreenShowcase(input({ now: new Date(iso) }));
      builtAt.set(iso, from);
      const names = new Map(from.writes.filter((write) => write.table === "medications" && write.mode === "upsert").flatMap((write) => write.rows).map((row) => [row.id, row]));
      const { summary } = await loadTodayTracking({
        roleKey, siteId: site, canChecklist,
        people: (site === pad(11) ? PEOPLE.slice(0, 2) : PEOPLE.slice(2)).map((id) => ({ id, name: id })),
        api: {
          getSiteShiftNotes: async () => rowsOf("shift_notes", from).filter((row) => row.note_date).map((row) => ({ individualId: row.individual_id, noteDate: row.note_date })),
          getMedInventory: async (id: string) => rowsOf("med_inventory", from).filter((row) => row.individual_id === id).map((row) => ({ medicationId: row.medication_id, medicationName: names.get(row.medication_id)!.name, kind: "scheduled", doseTimes: row.dose_times })),
          getMedDoseMarks: async (id: string, date: string) => rowsOf("med_dose_marks", from).filter((row) => row.individual_id === id && row.dose_date === date).map((row) => ({ medicationId: row.medication_id, doseTime: row.dose_time, status: row.status })),
          getIspData: async (id: string) => ({ programs: rowsOf("isp_programs", from).filter((row) => row.individual_id === id).map((row) => ({ status: row.status, effectiveOn: row.effective_on, expiresOn: row.expires_on })) }),
          listWeeklyChecklists: async () => rowsOf("hm_weekly_checklists", from).filter((row) => row.site_id === site).map((row) => ({ weekOf: row.week_of, weekStart: row.week_start, items: row.items })),
          // Counts are work listed beside the card, never part of its percent. The seed writes none.
          getControlledCount: async () => ({ siteId: site, slot: { countDate: iso.slice(0, 10), shiftBlock: "day", changeAt: iso }, medications: [], count: null, openDiscrepancies: [], missed: [] }),
        } as unknown as Parameters<typeof loadTodayTracking>[0]["api"],
      });
      return summary;
    } finally {
      mock.timers.setTime(NOW.getTime());
    }
  };

  it("is under way at both homes on every day of the week, at any hour: never 0%, never 100%", async () => {
    // Sunday Dec 20 to Saturday Dec 26, and the first days of a new month and year.
    for (const date of ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-31", "2027-01-01"]) {
      for (const time of ["00:10", "07:10", "09:10", "15:10", "23:50"]) {
        for (const site of [pad(11), pad(12)]) {
          const summary = await homeAt(new Date(`${date}T${time}:00-06:00`).toISOString(), site, "administrator", true);
          assert.deepEqual(summary.segments.map((part) => part.id), ["medications", "ispData", "checklists"]);
          assert.ok(summary.overallPercent > 0 && summary.overallPercent < 100, `${date} ${time} ${site.slice(-2)}: ${summary.overallPercent}%`);
        }
      }
    }
  });

  it("shows some of today's items recorded and some not, in the hours screenshots are taken", async () => {
    const parts = async (site: string, roleKey: string, canChecklist: boolean) => (await homeAt("2026-12-24T16:10:00.000Z", site, roleKey, canChecklist)).segments.map((part) => `${part.label} ${part.fractionText}`);
    assert.deepEqual(await parts(pad(11), "administrator", true), ["Medications 2 of 5", "ISP Data 1 of 2", "Checklists 15 of 26"]);
    assert.deepEqual(await parts(pad(12), "house_manager", true), ["Medications 4 of 4", "ISP Data 1 of 2", "Checklists 15 of 26"]);
    // A DSP has no checklists, and is still part way through the day shift.
    assert.deepEqual(await parts(pad(12), "dsp", false), ["Medications 4 of 4", "ISP Data 1 of 2"]);
  });
});
