/**
 * Runs every Report Library entry against the demo agency, the way a person
 * would: walk the homes, then the people, until the entry has something to
 * print. Shared by the print tests and scripts/verify-report-library.ts.
 */
import { jsPDF } from "jspdf";
import { todayIso } from "../data/chart";
import { LocalApi, MemoryStore } from "../data/localApi";
import { monthKeyFrom } from "../data/monthlyChecks";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import { REPORT_LIBRARY, type ReportDefinition } from "../features/reports/reportLibrary";
import {
  listReportRecordOptions, REPORT_RUNNERS, type ReportFile, type ReportRunContext, type ReportScopeSelection,
} from "../features/reports/reportRunners";

export interface ReportRun {
  id: string;
  roleKey: string;
  file: ReportFile | null;
  /** The jsPDF documents drawn on the run that succeeded. */
  docs: jsPDF[];
  error: string;
}

export async function demoContext(roleKey: string): Promise<ReportRunContext> {
  const seed = createEvergreenSeed();
  const membership = seed.memberships.find((row) => row.agencyId === seed.agencies[0]?.id && row.roleKey === roleKey);
  const profile = seed.profiles.find((row) => row.id === membership?.userId);
  if (!profile) throw new Error(`No demo user with role ${roleKey}`);
  const api = new LocalApi(new MemoryStore(structuredClone(seed)));
  const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: profile.username, password: DEMO_PASSWORD });
  return { api, session, workspace: await api.loadWorkspace(session) };
}

function daysAgoIso(days: number): string {
  const date = new Date(`${todayIso()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** The most specific role the entry allows that the demo agency has. */
function roleFor(def: ReportDefinition): string {
  return def.roles.find((role) => role === "house_manager" && def.module === "Mileage")
    ?? def.roles.find((role) => ["administrator", "house_manager", "nurse"].includes(role))
    ?? def.roles[0];
}

export async function runEveryReport(): Promise<ReportRun[]> {
  const contexts = new Map<string, ReportRunContext>();
  const runs: ReportRun[] = [];
  let drawn: jsPDF[] = [];
  const plugin = jsPDF.API as unknown as { events: [string, (this: jsPDF) => void][] };
  const hook: [string, (this: jsPDF) => void] = ["initialized", function () { drawn.push(this); }];
  plugin.events.push(hook);
  try {
    for (const def of REPORT_LIBRARY) {
      const roleKey = roleFor(def);
      const run: ReportRun = { id: def.id, roleKey, file: null, docs: [], error: "" };
      runs.push(run);
      if (!contexts.has(roleKey)) contexts.set(roleKey, await demoContext(roleKey));
      const ctx = contexts.get(roleKey)!;
      const people = ctx.workspace.individuals;
      const sites = def.scopes.includes("site") ? ctx.workspace.sites : [null];
      const scopes = sites.flatMap((site) =>
        (def.scopes.includes("individual") ? people.filter((row) => row.siteId === site?.id) : [null])
          .map((person) => ({ siteId: site?.id ?? null, individualId: person?.id ?? null })));
      for (const where of scopes) {
        const scope: ReportScopeSelection = {
          ...where, monthKey: monthKeyFrom(todayIso()), year: Number(todayIso().slice(0, 4)),
          from: daysAgoIso(13), to: todayIso(), staffUserId: ctx.workspace.staff[0]?.id ?? null,
        };
        if (def.recordKind) {
          const [first] = await listReportRecordOptions(ctx, def, scope);
          if (!first) continue;
          scope.recordId = first.id;
        }
        drawn = [];
        try {
          run.file = await REPORT_RUNNERS[def.id](ctx, scope);
          run.docs = drawn;
          run.error = "";
          break;
        } catch (failure) {
          run.error = failure instanceof Error ? failure.message : String(failure);
        }
      }
      if (!run.file && !run.error) run.error = "nothing in the demo data fits this report";
    }
  } finally {
    plugin.events.splice(plugin.events.indexOf(hook), 1);
  }
  return runs;
}
