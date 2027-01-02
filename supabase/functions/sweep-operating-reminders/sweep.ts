import { medicationOrderReminders } from "../../../src/data/medicationOrderReminders.ts";
import { latestCertificateReminders, type CertificateReminderFact } from "../../../src/data/certificateReminders.ts";
import { buildNotificationRow } from "../../../src/features/notifications/notify.ts";
/**
 * The sweep itself, kept free of Deno and jsr imports so the unit suite can
 * drive it with a stub client. index.ts handles the request and auth.
 */
import { zonedWallTimeMs } from "../../../src/data/dueItems.ts";
import { AGENCY_TIME_ZONE, agencyClock, noticesForAgency, prnNoticeKeys, unmarkedDoseRefreshes, type OperatingNotice } from "../../../src/data/operatingReminders.ts";
import { operatingRulesFrom, type EffectiveRule } from "../../../src/data/rules.ts";

// Only the calls the sweep makes; supabase-js's client satisfies it.
// deno-lint-ignore no-explicit-any
export type SweepClient = { from: (table: string) => any; rpc: (name: string, args?: Record<string, unknown>) => any };
type SupabaseClient = SweepClient;

async function rulesFor(admin: SupabaseClient, agencyId: string) {
  const { data, error } = await admin.rpc("effective_rules", {
    p_agency_id: agencyId,
    p_site_id: null,
  });
  if (error || !data) return operatingRulesFrom(null);
  return operatingRulesFrom(
    (data as Array<Record<string, unknown>>).map(
      (row): EffectiveRule => ({
        key: String(row.key),
        value: row.value as EffectiveRule["value"],
        lock: (row.lock as EffectiveRule["lock"]) ?? "agency",
        source: (row.source as EffectiveRule["source"]) ?? "default",
      }),
    ),
  );
}

type Row = Record<string, unknown>;

/** What the sweep must know about every agency before it can tell who is owed anything. */
type AgencyRows = { sites: Row[]; memberships: Row[]; people: Row[]; certificates: Row[]; orders: Row[] };

const PAGE_ROWS = 1000;

/** The longest lead time an agency can set (rules.ts, certification_reminder_days). */
const LONGEST_CERTIFICATE_LEAD_DAYS = 365;

/** Every row, a page at a time: the database returns at most 1,000 per request. */
// deno-lint-ignore no-explicit-any
async function allRows(query: () => any): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await query().order("id").range(rows.length, rows.length + PAGE_ROWS - 1);
    if (error || !data) throw new Error("Could not load the agencies' records.");
    rows.push(...data);
    if (data.length < PAGE_ROWS) return rows;
  }
}

/**
 * Reads those tables once for all the given agencies, then sorts the rows by
 * agency. Asking agency by agency cost a full set of requests every 5 minutes
 * for each one, even an agency with nothing in it.
 */
async function loadAgencyRows(admin: SupabaseClient, agencyIds: string[], now = new Date()): Promise<Map<string, AgencyRows>> {
  // A later expiry cannot be due a reminder yet. The extra day covers time zones.
  const lastExpiry = new Date(now.getTime() + (LONGEST_CERTIFICATE_LEAD_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
  const read = (table: string, columns: string) => admin.from(table).select(columns).in("agency_id", agencyIds);
  const [sites, memberships, people, certificates, orders] = await Promise.all([
    allRows(() => read("sites", "id, agency_id, name")),
    allRows(() => read("memberships", "agency_id, user_id, role_key, role, site_id, expires_on")),
    // T456: a discharged person gets no reminders (MAR, notes and order
    // reviews stop with the discharge).
    allRows(() => read("individuals", "id, agency_id, full_name, site_id").eq("status", "active")),
    allRows(() => read("staff_certificates", "id, agency_id, user_id, cert_name, expires_on").lte("expires_on", lastExpiry)),
    allRows(() => read("medication_orders", "id, agency_id, individual_id, medication_name, end_review_date")
      .eq("status", "active").not("end_review_date", "is", null)),
  ]);
  const byAgency = new Map<string, AgencyRows>(agencyIds.map((id) =>
    [id, { sites: [], memberships: [], people: [], certificates: [], orders: [] }]));
  for (const [key, rows] of Object.entries({ sites, memberships, people, certificates, orders })) {
    for (const row of rows) byAgency.get(String(row.agency_id))?.[key as keyof AgencyRows].push(row);
  }
  return byAgency;
}

export async function sweepAgency(admin: SupabaseClient, agencyId: string, now = new Date(), loaded?: AgencyRows) {
  const clock = agencyClock(now);
  const dayStart = new Date(zonedWallTimeMs(clock.yesterday, 0, AGENCY_TIME_ZONE)).toISOString();
  const dayEnd = new Date(zonedWallTimeMs(clock.yesterday, 36 * 60, AGENCY_TIME_ZONE)).toISOString();
  // Each request is a round trip: run the ones that do not depend on each
  // other together, or the cron call gives up before the sweep finishes.
  const [rules, rows, { data: events }] = await Promise.all([
    rulesFor(admin, agencyId),
    loaded ?? loadAgencyRows(admin, [agencyId], now).then((all) => all.get(agencyId)!),
    admin
      .from("audit_events")
      .select("action, target_id, actor_id, created_at")
      .eq("agency_id", agencyId)
      .in("action", ["medication.prn", "medication.prn_followup", "medication.prn_effectiveness"])
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const { sites: siteRows, people: peopleRows, certificates: certificateRows, orders: orderRows } = rows;
  const memberships = rows.memberships.map((row) => ({
    userId: String(row.user_id),
    role: String(row.role_key ?? row.role ?? ""),
    siteId: row.site_id ? String(row.site_id) : null,
    expiresOn: row.expires_on ? String(row.expires_on).slice(0, 10) : null,
  }));
  const activeMemberIds = new Set(memberships
    .filter((member: { expiresOn: string | null }) => !member.expiresOn || member.expiresOn >= clock.today)
    .map((member: { userId: string }) => member.userId));
  // Certificate reminders run alongside the rest of the sweep. The outcome is
  // captured here so a failure is reported at the end, never left unhandled.
  const certificateDelivery = deliverCertificateReminders(
    admin,
    agencyId,
    certificateRows.flatMap((row) =>
      activeMemberIds.has(String(row.user_id)) ? [{
        certificateId: String(row.id), userId: String(row.user_id),
        certName: String(row.cert_name), expiresOn: String(row.expires_on),
      }] : [],
    ),
    rules.certificationReminderDays,
    clock.today,
  ).then((count) => ({ count, error: null as unknown }), (error: unknown) => ({ count: 0, error }));
  const peopleById = new Map(peopleRows.map((row) => [
    String(row.id), { name: String(row.full_name), siteId: row.site_id ? String(row.site_id) : null },
  ] as const));
  const orderNotices = orderRows.flatMap((row) => {
    const person = peopleById.get(String(row.individual_id));
    return person ? medicationOrderReminders({
      id: String(row.id), agencyId, status: "active", medicationName: String(row.medication_name),
      endReviewDate: row.end_review_date ? String(row.end_review_date) : null,
    }, person, memberships, clock.today, rules.orderReminderDays) : [];
  });
  const orderDelivery = orderNotices.length
    ? admin.from("notifications").upsert(orderNotices.map(buildNotificationRow), {
        onConflict: "agency_id,dedupe_key", ignoreDuplicates: true, count: "exact",
      })
    : Promise.resolve({ count: 0, error: null });
  const expiryDelivery = async () => {
    const [orders, certificates] = await Promise.all([orderDelivery, certificateDelivery]);
    if (orders.error || certificates.error) throw new Error("Could not queue expiry reminders.");
    return Number(orders.count ?? 0) + certificates.count;
  };
  if (!siteRows.length) return expiryDelivery();
  const siteIds = siteRows.map((row) => String(row.id));
  const people = peopleRows
    .filter((row) => row.site_id)
    .map((row) => ({
      id: String(row.id),
      name: String(row.full_name ?? ""),
      siteId: String(row.site_id),
    }));
  const peopleIds = people.map((person: { id: string }) => person.id);
  const profileIds = [...new Set(memberships.map((row: { userId: string }) => row.userId))];
  const none = Promise.resolve({ data: [] as Record<string, unknown>[] });
  // T558: started alongside the batch below so it adds no round trip.
  const scheduleReadsPending = Promise.all(
    siteIds.map((siteId: string) =>
      admin
        .from("hr_shifts")
        .select("id")
        .eq("agency_id", agencyId)
        .eq("site_id", siteId)
        .neq("status", "cancelled")
        .limit(1)
        .then((read: { data?: unknown[] | null; error?: unknown }) => read),
    ),
  );
  const [
    { data: factRows },
    { data: profileRows },
    { data: noteRows },
    { data: aloneRows },
    { data: medRows },
    { data: shiftRows, error: shiftError },
  ] = await Promise.all([
    admin.from("site_facts").select("site_id, facts").eq("agency_id", agencyId).in("site_id", siteIds),
    profileIds.length ? admin.from("profiles").select("id, full_name").in("id", profileIds) : none,
    peopleIds.length
      ? admin
          .from("shift_notes")
          .select("individual_id, staff_user_id, shift, note_date, hr_shift_id")
          .eq("agency_id", agencyId)
          .in("individual_id", peopleIds)
          .eq("note_date", clock.yesterday)
          .is("deleted_at", null)
      : none,
    peopleIds.length
      ? admin
          .from("alone_time_windows")
          .select("id, agency_id, individual_id, recurrence, weekday, on_date, start_time, end_time, note, created_by, created_by_name, created_at, updated_at, deleted_at")
          .eq("agency_id", agencyId)
          .is("deleted_at", null)
          .in("individual_id", peopleIds)
      : none,
    peopleIds.length
      ? admin
          .from("medications")
          .select("id, name, individual_id, kind, strength")
          .eq("agency_id", agencyId)
          .in("individual_id", peopleIds)
      : none,
    admin
      .from("hr_shifts")
      .select("id, site_id, staff_id, starts_at, ends_at")
      .eq("agency_id", agencyId)
      .in("site_id", siteIds)
      .in("status", ["scheduled", "published"])
      .not("staff_id", "is", null)
      .lt("starts_at", dayEnd)
      .gt("ends_at", dayStart),
  ]);
  const factsBySite = new Map(
    (factRows ?? []).map((row: Record<string, unknown>) => [String(row.site_id), row.facts]),
  );
  const medIds = (medRows ?? []).map((row: Record<string, unknown>) => String(row.id));
  const shiftStaffIds = [...new Set((shiftRows ?? []).map((row) => String(row.staff_id)))];
  const missingStaff = shiftStaffIds.filter((id) => !(profileRows ?? []).some((row) => String(row.id) === id));
  // T119: read each med's activation first dose; fall back to the pre-T119
  // columns if the migration has not landed, so the sweep never goes quiet.
  const inventoryRead = async () => {
    const withFirst = await admin
      .from("med_inventory")
      .select("medication_id, dose_times, first_dose_date, first_dose_time")
      .eq("agency_id", agencyId)
      .in("medication_id", medIds);
    if (!withFirst.error) return withFirst;
    return admin
      .from("med_inventory")
      .select("medication_id, dose_times")
      .eq("agency_id", agencyId)
      .in("medication_id", medIds);
  };
  const [{ data: inventoryRows }, { data: markRows }, { data: extraProfiles }] = await Promise.all([
    medIds.length ? inventoryRead() : none,
    medIds.length
      ? admin
          .from("med_dose_marks")
          .select("medication_id, dose_date, dose_time, status")
          .eq("agency_id", agencyId)
          .eq("dose_date", clock.today)
          .in("medication_id", medIds)
      : none,
    missingStaff.length ? admin.from("profiles").select("id, full_name").in("id", missingStaff) : none,
  ]);
  const shiftNames = new Map(
    [...(profileRows ?? []), ...(extraProfiles ?? [])].map((row) => [String(row.id), String(row.full_name ?? "Staff")]),
  );
  const scheduledShifts = shiftError
    ? []
    : (shiftRows ?? []).map((row) => ({
        id: String(row.id),
        siteId: String(row.site_id),
        staffUserId: String(row.staff_id),
        staffName: shiftNames.get(String(row.staff_id)) ?? "Staff",
        startsAt: String(row.starts_at),
        endsAt: String(row.ends_at),
      }));
  // T558: which homes run on a schedule (ever had a not-cancelled shift).
  // On those, a day with no shift owes no note. A failed read leaves the
  // list undefined, so the sweep falls back to the assigned DSPs and never
  // goes quiet.
  const scheduleReads = await scheduleReadsPending;
  const scheduledSiteIds = scheduleReads.some((read) => read.error)
    ? undefined
    : siteIds.filter((_, index) => (scheduleReads[index].data ?? []).length > 0);
  const notices = noticesForAgency({
    now,
    rules,
    sites: siteRows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      facts: factsBySite.get(String(row.id)) ?? {},
    })),
    memberships,
    profiles: (profileRows ?? []).map((row) => ({
      id: String(row.id),
      fullName: String(row.full_name ?? ""),
    })),
    individuals: people,
    notes: (noteRows ?? []).map((row) => ({
      individualId: String(row.individual_id),
      staffUserId: String(row.staff_user_id ?? ""),
      shift: String(row.shift ?? ""),
      noteDate: String(row.note_date ?? ""),
      hrShiftId: row.hr_shift_id ? String(row.hr_shift_id) : null,
    })),
    scheduledShifts,
    scheduledSiteIds,
    aloneTime: (aloneRows ?? []).map((row) => ({
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      recurrence: row.recurrence ?? "once",
      weekday: row.weekday === null || row.weekday === undefined ? null : Number(row.weekday),
      onDate: row.on_date ? String(row.on_date).slice(0, 10) : null,
      startTime: String(row.start_time ?? "").slice(0, 5),
      endTime: String(row.end_time ?? "").slice(0, 5),
      note: String(row.note ?? ""),
      createdBy: row.created_by ? String(row.created_by) : null,
      createdByName: String(row.created_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    })),
    medications: (medRows ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name ?? ""),
      individualId: String(row.individual_id),
      kind: String(row.kind ?? ""),
      strength: String(row.strength ?? ""),
    })),
    doseTimes: (inventoryRows ?? []).map((row) => ({
      medicationId: String(row.medication_id),
      doseTimes: Array.isArray(row.dose_times) ? row.dose_times.map(String) : [],
      // T119: no unmarked-dose notice for a slot before the first dose.
      firstDoseDate: row.first_dose_date ? String(row.first_dose_date) : null,
      firstDoseTime: row.first_dose_time ? String(row.first_dose_time) : null,
    })),
    marks: (markRows ?? []).map((row) => ({
      medicationId: String(row.medication_id),
      doseDate: String(row.dose_date ?? ""),
      doseTime: String(row.dose_time ?? ""),
      status: String(row.status ?? ""),
    })),
    prnEvents: (events ?? []).map((row) => ({
      action: String(row.action),
      targetId: row.target_id ? String(row.target_id) : null,
      actorId: row.actor_id ? String(row.actor_id) : null,
      createdAt: String(row.created_at),
    })),
  });
  const queued = await queueCareNotices(admin, agencyId, notices.filter((notice) => notice.userId));
  const unmarkedRefreshes = unmarkedDoseRefreshes(notices);
  if (unmarkedRefreshes.length) {
    await admin.rpc("rearm_unmarked_dose_notices", {
      p_agency_id: agencyId,
      p_notices: unmarkedRefreshes,
      p_repeat_minutes: rules.unrecordedReminderMinutes,
    });
  }
  const prnKeys = prnNoticeKeys(notices);
  if (prnKeys.length) {
    await admin.rpc("rearm_prn_repeat_notices", {
      p_agency_id: agencyId,
      p_dedupe_keys: prnKeys,
      p_repeat_minutes: rules.prnReminderRepeatMinutes,
    });
  }
  if (!shiftError) {
    const liveIds = [...new Set(
      notices
        .filter((notice) => notice.type === "documentation.missing_note")
        .map((notice) => {
          const rest = notice.dedupeKey.slice("documentation.missing_note:".length);
          const parts = rest.split(":");
          return parts.slice(0, -2).join(":");
        }),
    )];
    await admin.rpc("retire_stale_missing_note_notices", {
      p_agency_id: agencyId,
      p_service_date: clock.yesterday,
      p_individual_ids: peopleIds,
      p_live_ids: liveIds,
    });
  }
  return queued + await expiryDelivery();
}

/**
 * Stores one agency's care notices and returns how many were new. An open
 * notice is offered again on every run, so they go in one insert that skips
 * the ones already stored, not one request each. If that insert is refused,
 * each notice is sent on its own, so one bad row cannot hold back the rest.
 */
async function queueCareNotices(admin: SupabaseClient, agencyId: string, notices: OperatingNotice[]): Promise<number> {
  if (!notices.length) return 0;
  const batch = await admin.from("notifications").upsert(
    notices.map((notice) => buildNotificationRow({ ...notice, agencyId })),
    { onConflict: "agency_id,dedupe_key", ignoreDuplicates: true, count: "exact" },
  );
  if (!batch.error) return Number(batch.count ?? 0);
  let queued = 0;
  for (const notice of notices) {
    const { data, error } = await admin.rpc("queue_system_notice", {
      p_agency_id: agencyId,
      p_user_id: notice.userId,
      p_role_key: null,
      p_type: notice.type,
      p_title: notice.title,
      p_body: notice.body,
      p_deep_link: notice.deepLink,
      p_entity_id: notice.entityId,
      p_dedupe_key: notice.dedupeKey,
    });
    if (!error) queued += Number(data ?? 0);
  }
  return queued;
}

/**
 * Certificate reminders for one agency: the holder plus the HR and
 * Administrator seats, at each configured lead time and once expired.
 * queue_certificate_reminders re-checks every notice against the agency's own
 * certificates before it stores anything, and skips any it has already sent.
 * Returns how many notices were new.
 */
export async function deliverCertificateReminders(
  admin: SupabaseClient,
  agencyId: string,
  certificates: CertificateReminderFact[],
  thresholds: number[],
  today: string,
): Promise<number> {
  const due = latestCertificateReminders(agencyId, certificates, thresholds, today);
  if (!due.length) return 0;
  // The HR and Administrator notices name the person, so read their names.
  const dueIds = new Set(due.map((notice) => notice.entityId));
  const holderIds = [...new Set(certificates
    .filter((cert) => dueIds.has(cert.certificateId))
    .map((cert) => cert.userId))];
  const { data: profileRows, error: profileError } = await admin
    .from("profiles").select("id, full_name").in("id", holderIds);
  // A notice is sent once, so never send one without the name: retry next run.
  if (profileError) throw new Error("Could not read certificate holders.");
  const names = new Map((profileRows ?? []).map((row: Record<string, unknown>) =>
    [String(row.id), String(row.full_name ?? "")] as const));
  const notices = latestCertificateReminders(
    agencyId,
    certificates.map((cert) => ({ ...cert, holderName: names.get(cert.userId) ?? "" })),
    thresholds,
    today,
  );
  const { data, error } = await admin.rpc("queue_certificate_reminders", {
    p_agency_id: agencyId,
    p_notices: notices.map(buildNotificationRow),
  });
  if (error) throw new Error("Could not queue certificate reminders.");
  return Number(data ?? 0);
}


const SHARED_READ_AGENCIES = 50;

/** Sweeps every agency; null when a care sweep fails. */
export async function sweepAgencies(admin: SweepClient, agencyIds: string[]): Promise<number | null> {
  const loaded = new Map<string, AgencyRows>();
  const groups: string[][] = [];
  for (let i = 0; i < agencyIds.length; i += SHARED_READ_AGENCIES) groups.push(agencyIds.slice(i, i + SHARED_READ_AGENCIES));
  await Promise.all(groups.map(async (ids) => {
    // If a shared read fails, each of these agencies reads its own rows below,
    // so one agency's trouble cannot silence the others.
    const rows = await loadAgencyRows(admin, ids).catch(() => null);
    rows?.forEach((value, id) => loaded.set(id, value));
  }));
  // Agencies share nothing else, so they are swept side by side.
  const counts = await Promise.all(
    agencyIds.map(async (id) => {
      const rows = loaded.get(id);
      // Every reminder is about a home, an active person or a certificate
      // (an order is always an active person's). The care sweep covers active
      // people only.
      const hasPeople = !rows || rows.people.length > 0;
      const owesReminders = hasPeople || rows.sites.length > 0 || rows.certificates.length > 0;
      const [queued, { data: careQueued, error: careError }] = await Promise.all([
        owesReminders ? sweepAgency(admin, id, undefined, rows).catch(() => null) : 0,
        hasPeople ? admin.rpc("sweep_care_screening", { p_agency_id: id }) : { data: 0, error: null },
      ]);
      return careError || queued === null ? null : queued + Number(careQueued ?? 0);
    }),
  );
  return counts.includes(null) ? null : counts.reduce((sum: number, n) => sum + (n ?? 0), 0);
}
