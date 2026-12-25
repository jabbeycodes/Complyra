/**
 * What the demo's score and house screens show for Evergreen, read through the
 * real HostedApi and worked out by the app's own functions. Nothing is scored
 * here: this only loads what the screens load.
 *
 * Read-only check after a seed. Fails when the demo reads perfect, unhealthy or
 * has no named gap. Add --json for every detail:
 *   SUPABASE_URL=… SUPABASE_ANON_KEY=… npm run verify:evergreen-scores
 */
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { buildScoreFactsForData, type CommandCenterData } from "../src/components/CommandCenter";
import { computeComplianceScore, mergeFacts } from "../src/data/complianceScore";
import { HostedApi } from "../src/data/hostedApi";
import { centralTodayIso } from "../src/data/menuRecords";
import { isSiteReviewInPlace, normalizeSiteFacts } from "../src/data/siteReview";
import { DEMO_PASSWORD, type SessionUser } from "../src/data/types";
import { consentRequirementItems } from "../src/features/overview/consentCompliance";
import { housePool } from "../src/features/overview/houseCompliance";
import { loadTodayTracking } from "../src/features/mobile/useTodayTracking";
import { buildScoreSet, scoreOf, type ScoreKind, type ScorePool } from "../src/features/scores/scoreModel";
import { currentWeekStart, coverageQueryWindow } from "../src/features/coverage/coverageWeek";

/** Founder ruling (2026-12-22): healthy but imperfect, high 80s to low 90s, never 100. */
export const HEALTHY_BAND = { min: 86, max: 94 };

/** What is wrong with the demo's standing; empty when it is healthy, imperfect and every gap can be seen. */
export function standingProblems(found: Awaited<ReturnType<typeof readEvergreenScores>>): string[] {
  const problems: string[] = [];
  const inBand = (name: string, score: number | null) => {
    if (score === null || score < HEALTHY_BAND.min || score > HEALTHY_BAND.max) problems.push(`${name} is ${score}, outside ${HEALTHY_BAND.min} to ${HEALTHY_BAND.max}`);
  };
  inBand("Audit Me", found.audit.score);
  inBand("Agency score", found.combined.agency.score);
  for (const house of found.houses) {
    inBand(`${house.name} ring`, house.ring);
    if (!house.agency.attention.length || !house.dmh.attention.length) problems.push(`${house.name} has an empty attention list`);
  }
  for (const house of found.houses) {
    if (house.today.percent <= 0 || house.today.percent >= 100) problems.push(`${house.name} reads ${house.today.percent}% on the phone's Today's tracking, which should be under way`);
  }
  const notes = found.houses.flatMap((house) => house.due.filter((item) => item.kind === "shift_note"));
  if (notes.length !== 1 || !notes[0].staff) problems.push(`expected one missing Shift note with a name on it, found ${notes.length}`);
  return problems;
}

const pool = (row: ScorePool) => ({ score: row.score, total: row.total, attention: row.attention.map((item) => `${item.siteName}: ${item.title} · ${item.detail}`) });

export async function readEvergreenScores(api: HostedApi, session: SessionUser, now = new Date()) {
  const today = centralTodayIso(now);
  const workspace = await api.loadWorkspace(session);
  const sites = workspace.sites.filter((site) => ["Cedar House", "Willow House"].includes(site.name));
  const people = workspace.individuals.filter((person) => sites.some((site) => site.id === person.siteId));
  const week = coverageQueryWindow(currentWeekStart(now));
  const [checklists, audits, consents, certs, clearance, medications, due, shifts] = await Promise.all([
    api.listWeeklyChecklists(), api.listQaAudits(), api.getConsents(), api.certificatesExpiringSoon(36500), api.listStaffNeedingClearance(),
    Promise.all(people.map((person) => api.getMedInventory(person.id))),
    Promise.all(sites.map((site) => api.getSiteDueItems(site.id))),
    Promise.all(sites.map((site) => api.getShiftAccountability(site.id, week.fromIso, week.toIso))),
  ]);
  const latest = sites.flatMap((site) => audits.filter((row) => row.siteId === site.id && row.status === "finalized").sort((a, b) => b.year - a.year || b.quarter - a.quarter).slice(0, 1));
  const qaAudits = await Promise.all(latest.map(async (audit) => ({ audit, items: await api.getQaAuditItems(audit.id) })));

  // Today's tracking on the phone's Home, as this administrator sees it.
  const tracking = await Promise.all(sites.map((site) => loadTodayTracking({ api, roleKey: session.roleKey, siteId: site.id, people: people.filter((person) => person.siteId === site.id), canChecklist: true })));

  // The Dashboard and house donuts (useScoreSet).
  const consent = { kind: "ready" as const, items: consentRequirementItems(consents, new Map(sites.map((site) => [site.id, site.name]))) };
  const set = buildScoreSet({
    today, now, sites, consent, planStacks: workspace.planStacks, requirements: workspace.requirements, monthly: workspace.monthly, monthlyDue: workspace.monthlyDue,
    individuals: people.map((person) => ({ id: person.id, name: person.name, siteId: person.siteId, enrolledOn: person.profile?.enrolledOn ?? null })),
    siteReviewInPlace: new Map(sites.map((site) => [site.id, isSiteReviewInPlace(workspace.siteReviews.find((row) => row.siteId === site.id), normalizeSiteFacts(site), today)])),
    checklists: { state: "ready", value: checklists }, qaAudits: { state: "ready", value: qaAudits },
  });
  const scoresFor = (siteIds?: string[]) => Object.fromEntries((["agency", "dmh", "qa"] as const).map((kind) => [kind, pool(scoreOf(set, kind, siteIds ? { siteIds } : {}))])) as Record<ScoreKind, ReturnType<typeof pool>>;

  // Audit Me (CommandCenter).
  const facts = buildScoreFactsForData({
    certs, clearance, checklists, medications: medications.flat(), staff: workspace.staff, sites, individuals: people, requirements: workspace.requirements,
    actions: [], snapshots: [],
  } as CommandCenterData);
  const audit = computeComplianceScore(mergeFacts(facts));

  return {
    today,
    audit: { score: audit.score, band: audit.band, breakdown: audit.breakdown },
    combined: scoresFor(),
    houses: sites.map((site, index) => ({
      name: site.name,
      audit: computeComplianceScore(facts.find((row) => row.siteId === site.id)!).score,
      /** The Overview's house ring. */
      ring: housePool(site.name, workspace.requirements, consent).population.score,
      ...scoresFor([site.id]),
      today: { percent: tracking[index].summary.overallPercent, parts: tracking[index].summary.segments.map((part) => `${part.label} ${part.fractionText}`) },
      /** The house page's "Due items": yesterday's notes and today's doses. */
      due: due[index].items.map((item) => ({ kind: item.kind, severity: item.severity, person: item.individualName, staff: item.shift?.staffName ?? null, text: `${item.title} · ${item.line2} · ${item.line3}` })),
      /** The house page's Coverage tab: ended shifts this week with something missing, by owner. */
      missingByShift: shifts[index].filter((row) => Date.parse(row.endsAt) <= now.getTime() && row.missingItems.length)
        .map((row) => ({ owner: row.ownerName, startsAt: row.startsAt, missing: row.missingItems.map((item) => `${item.kind}: ${item.label}`) })),
      openNow: shifts[index].filter((row) => Date.parse(row.startsAt) <= now.getTime() && Date.parse(row.endsAt) > now.getTime())
        .map((row) => ({ owner: row.ownerName, missing: row.missingItems.filter((item) => Date.parse(item.dueAt) <= now.getTime()).map((item) => `${item.kind}: ${item.label}`) })),
    })),
  };
}

async function main() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_ANON_KEY first.");
  const api = new HostedApi(createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }));
  const session = await api.signIn({ agencyCode: "EVERGREEN-MO", username: "sarah.mitchell", password: DEMO_PASSWORD });
  const found = await readEvergreenScores(api, session);
  await api.signOut();
  if (process.argv.includes("--json")) return console.log(JSON.stringify(found, null, 1));
  console.log(`Audit Me ${found.audit.score}`);
  for (const [name, row] of [["All homes", found.combined], ...found.houses.map((house) => [house.name, house] as const)] as const) console.log(`${name}: Agency ${row.agency.score}, DMH ${row.dmh.score}, QA ${row.qa.score}`);
  for (const house of found.houses) {
    console.log(`${house.name} phone Home, today: ${house.today.percent}% (${house.today.parts.join(", ")})`);
    for (const row of house.due) console.log(`${house.name} due: ${row.text}`);
    for (const row of house.missingByShift) console.log(`${house.name} shift ${row.startsAt}, ${row.owner}: ${row.missing.join("; ")}`);
  }
  const problems = standingProblems(found);
  if (problems.length) throw new Error(problems.join("; "));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
