/**
 * useScoreSet — feeds the shared score model (scoreModel.ts) from records
 * the viewer can already read, for the sites passed in. Every surface that
 * shows the Agency / DMH / QA scores (the program-site hero, the dashboard
 * compliance panel) calls this hook, so a house shows the same numbers
 * everywhere.
 *
 * Scoping stays at the data layer: `sites` must be sites the viewer can
 * see (workspace.sites is already RLS-scoped on hosted), and every list
 * read below is the viewer's own API read — nothing is widened here.
 *
 * Sources the viewer's role cannot read are passed as "excluded", so the
 * score is still shown and its basis says what is left out; sources still
 * loading (or failed) hold the figure back (T43 honest load).
 */
import { useEffect, useMemo, useState } from "react";
import { useData } from "../../data/DataProvider";
import { can } from "../../data/status";
import { todayIso } from "../../data/chart";
import { isSiteReviewInPlace, normalizeSiteFacts } from "../../data/siteReview";
import type { HmWeeklyChecklist } from "../../data/types";
import { useConsentScoreInput } from "../consents/useConsentRegister";
import { canSeeSiteChecklists } from "../siteDetail/siteTabs";
import { buildScoreSet, type Loadable, type QaSiteAudit, type ScoreSet } from "./scoreModel";

export function canSeeQaScores(session: Parameters<typeof can>[0] | null): boolean {
  return Boolean(
    session && (can(session, "audit.read") || can(session, "qa.audit") || can(session, "audit.export")),
  );
}

/**
 * @param siteIds the sites to score (null = every site in the workspace).
 * @param version bump to re-read QA audits and checklists (e.g. after a
 *   QA dispute is resolved, so the grade updates on screen).
 */
export function useScoreSet(siteIds: readonly string[] | null, version = 0): ScoreSet | null {
  const { api, session, workspace } = useData();
  const consent = useConsentScoreInput(workspace?.sites ?? []);
  const showChecklists = canSeeSiteChecklists(session);
  const showQa = canSeeQaScores(session);
  const siteKey = siteIds ? [...siteIds].sort().join(",") : "*";

  const [checklists, setChecklists] = useState<Loadable<HmWeeklyChecklist[]>>({ state: "loading" });
  const [qaAudits, setQaAudits] = useState<Loadable<QaSiteAudit[]>>({ state: "loading" });

  useEffect(() => {
    let current = true;
    if (!showChecklists) {
      setChecklists({ state: "excluded" });
    } else {
      setChecklists({ state: "loading" });
      const ids = siteIds ? [...siteIds] : null;
      const read =
        ids && ids.length === 1
          ? api.listWeeklyChecklists({ siteId: ids[0] })
          : api.listWeeklyChecklists();
      read.then(
        (rows) => { if (current) setChecklists({ state: "ready", value: rows }); },
        () => { if (current) setChecklists({ state: "error" }); },
      );
    }
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, showChecklists, siteKey, version, workspace]);

  useEffect(() => {
    let current = true;
    if (!showQa) {
      setQaAudits({ state: "excluded" });
      return () => { current = false; };
    }
    setQaAudits({ state: "loading" });
    const ids = siteIds ? [...siteIds] : null;
    (async () => {
      const audits =
        ids && ids.length === 1 ? await api.listQaAudits({ siteId: ids[0] }) : await api.listQaAudits();
      // Only each site's latest finalized audit is scored, so only its
      // items are read.
      const latest = new Map<string, (typeof audits)[number]>();
      for (const audit of audits) {
        if (audit.status !== "finalized") continue;
        if (ids && !ids.includes(audit.siteId)) continue;
        const prior = latest.get(audit.siteId);
        if (!prior || audit.year > prior.year || (audit.year === prior.year && audit.quarter > prior.quarter)) {
          latest.set(audit.siteId, audit);
        }
      }
      const entries = await Promise.all(
        [...latest.values()].map(async (audit) => ({ audit, items: await api.getQaAuditItems(audit.id) })),
      );
      return entries;
    })().then(
      (value) => { if (current) setQaAudits({ state: "ready", value }); },
      () => { if (current) setQaAudits({ state: "error" }); },
    );
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, showQa, siteKey, version, workspace]);

  return useMemo(() => {
    if (!workspace) return null;
    const today = todayIso();
    const wanted = siteIds ? new Set(siteIds) : null;
    const sites = workspace.sites
      .filter((s) => !wanted || wanted.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, raw: s }));
    const siteReviewInPlace = new Map<string, boolean>();
    for (const site of sites) {
      const review = workspace.siteReviews.find((row) => row.siteId === site.id);
      siteReviewInPlace.set(site.id, isSiteReviewInPlace(review, normalizeSiteFacts(site.raw), today));
    }
    return buildScoreSet({
      today,
      now: new Date(),
      sites: sites.map(({ id, name }) => ({ id, name })),
      individuals: workspace.individuals.map((p) => ({
        id: p.id,
        name: p.name,
        siteId: p.siteId,
        photoUrl: p.photoUrl ?? null,
        enrolledOn: p.profile?.enrolledOn ?? null,
      })),
      requirements: workspace.requirements ?? [],
      consent,
      planStacks: workspace.planStacks ?? [],
      monthly: workspace.monthly,
      monthlyDue: workspace.monthlyDue,
      siteReviewInPlace,
      checklists,
      qaAudits,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, consent, checklists, qaAudits, siteKey]);
}
