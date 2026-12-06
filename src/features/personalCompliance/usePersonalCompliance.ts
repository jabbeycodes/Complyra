/**
 * usePersonalCompliance — the signed-in user's readiness for the Overview
 * card/strip and the mobile home card.
 *
 * HR P0 (H-17/H-19, 2026-12-05): this reads the ONE readiness engine
 * (useOwnReadiness → data/staffReadiness.ts) — the same verdict and the
 * same per-requirement roll-up as Employee Hub → My Compliance, Team
 * Compliance and the Staff list — instead of assembling its own roll-up.
 * `readiness` carries the READY / NOT READY verdict with its reasons;
 * `items` stays the per-requirement roll-up the donuts count.
 */
import { useMemo } from "react";
import type { ReadinessResult } from "../../data/hr";
import type {
  ReadinessApi,
  ReadinessStore,
  StaffReadiness,
} from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { useOwnReadiness } from "../readiness/useStaffReadiness";
import {
  summarizePersonalCompliance,
  type PersonalComplianceSummary,
} from "./personalCompliance";

export interface PersonalComplianceState {
  loading: boolean;
  error: string;
  items: ReadinessResult[];
  summary: PersonalComplianceSummary;
  /** The one readiness verdict (null/absent while loading or on error). */
  readiness?: StaffReadiness | null;
}

const EMPTY_SUMMARY = summarizePersonalCompliance([]);
const NO_ITEMS: ReadinessResult[] = [];

export function usePersonalCompliance(
  session: SessionUser | null,
  deps?: { store?: ReadinessStore; api?: ReadinessApi | null },
): PersonalComplianceState {
  const own = useOwnReadiness(session, deps);
  const items = own.readiness?.requirements ?? NO_ITEMS;
  const summary = useMemo(
    () => (items.length ? summarizePersonalCompliance(items) : EMPTY_SUMMARY),
    [items],
  );
  return {
    loading: own.loading && !own.readiness,
    error: own.error,
    items,
    summary,
    readiness: own.readiness,
  };
}
