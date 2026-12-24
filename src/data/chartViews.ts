/**
 * Who opened a chart (HIPAA audit controls). One entry per viewer and person
 * every 15 minutes, counted from the last entry written, so a reload or a tab
 * switch does not fill the list. The database sets the viewer, the agency and
 * the time and applies the 15 minutes (public.record_chart_view,
 * 20261224100000_chart_view_audit.sql); this file is the shared shape and the
 * demo store's copy of the rule.
 */
import type { Activity } from "../domain";
import { hasPermission } from "./permissions";
import type { SessionUser } from "./types";

export const CHART_VIEW_WINDOW_MINUTES = 15;

export interface ChartView {
  id: string;
  viewedAt: string;
  viewerName: string;
  individualName: string;
  /** Where the chart was opened: "web", "ios" or "android". */
  surface: string;
}

/** Demo store row (hosted: a phi_access_log 'view' row). */
export interface ChartViewRecord {
  id: string;
  agencyId: string;
  viewerId: string;
  individualId: string;
  viewedAt: string;
  surface: string;
}

/** Mirrors public.list_chart_views: administrators and auditors only. */
export function canReadChartViews(session: Pick<SessionUser, "permissions" | "roleKey">): boolean {
  return (
    (session.roleKey === "administrator" || session.roleKey === "auditor") &&
    hasPermission(session, "audit.read")
  );
}

const SURFACE_WORDS: Record<string, string> = { ios: " (iPhone app)", android: " (Android app)" };

/** A chart view as an Activity row, so the Activity page shows it like any other entry. */
export function chartViewActivity(view: ChartView): Activity {
  return {
    id: view.id,
    text: "Viewed chart",
    detail: `${view.viewerName} opened ${view.individualName}'s chart${SURFACE_WORDS[view.surface] ?? ""}.`,
    time: view.viewedAt,
    kind: "document",
  };
}
