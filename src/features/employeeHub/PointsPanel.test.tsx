import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { PointsPanel, type PointsApi } from "./PointsPanel";
import type { LatenessEntry, LatenessLedger } from "../../data/lateness";
import type { SessionUser } from "../../data/types";

const api = {} as PointsApi;
const entry = (userId: string, extra: Partial<LatenessEntry> = {}): LatenessEntry => ({
  id: `e-${userId}`, agencyId: "a", userId, kind: "late_note", points: 1,
  occurredAt: new Date().toISOString(), sourceKey: userId,
  disputeUntil: new Date(Date.now() + 86_400_000).toISOString(),
  disputedAt: null, disputeReason: null, decision: null, decisionReason: null,
  decidedByName: null, writeupId: null, cleared: false, ...extra,
});
const ledger = (entries: LatenessEntry[]): LatenessLedger => ({
  entries,
  writeups: [{ id: "w", agencyId: "a", userId: "dsp", status: "flagged", balance: 10, level: null, reason: null,
    decidedByName: null, decidedAt: null, correctiveActionId: null, flaggedAt: new Date().toISOString() }],
  writeupThreshold: 10, resetAfterWriteup: true,
  balances: [{ userId: "dsp", name: "Alex Morgan", balance: 10 }],
});
const view = (userId: string, roleKey: string, entries: LatenessEntry[], timezone = "") =>
  renderToStaticMarkup(
    <PointsPanel api={api} session={{ userId, roleKey, agencyIdentity: { timezone } } as SessionUser} initialLedger={ledger(entries)} />,
  );

test("staff can dispute their own point and cannot decide it", () => {
  const html = view("dsp", "dsp", [entry("dsp")]);
  assert.match(html, />Dispute</);
  assert.match(html, /−10/);
  assert.doesNotMatch(html, /Issue|Waive|To decide/);
});

test("a disputed or expired point has no dispute button", () => {
  assert.doesNotMatch(view("dsp", "dsp", [entry("dsp", { disputedAt: "2026-01-01", disputeReason: "x" })]), />Dispute</);
  assert.doesNotMatch(view("dsp", "dsp", [entry("dsp", { disputeUntil: "2026-01-01T00:00:00Z" })]), />Dispute</);
});

test("a manager decides write-ups and disputes; an auditor only reads", () => {
  const disputed = [entry("dsp", { disputedAt: new Date().toISOString(), disputeReason: "On leave" })];
  const manager = view("hm", "house_manager", disputed);
  assert.match(manager, /To decide/);
  assert.match(manager, />Issue</);
  assert.match(manager, />Decide</);
  const auditor = view("aud", "auditor", disputed);
  assert.doesNotMatch(auditor, />Issue<|>Waive<|>Decide<|My points/);
});

test("a point's dates are the agency's calendar days", () => {
  const point = entry("dsp", { occurredAt: "2026-12-20T06:30:00Z", disputeUntil: "2098-12-26T06:30:00Z" });
  const mountain = view("dsp", "dsp", [point], "America/Denver");
  assert.match(mountain, /Dec 19/);
  assert.match(mountain, /Dispute by Dec 25/);
  for (const zone of ["America/Chicago", ""]) {
    const central = view("dsp", "dsp", [point], zone);
    assert.match(central, /Dec 20/);
    assert.match(central, /Dispute by Dec 26/);
  }
});
