/**
 * Scores guide: every figure the copy quotes traces to its source
 * constant, every surface quote is the surface's own function output,
 * and every "How is this scored?" anchor lands on a rendered section.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MONTHLY_DUE_DAY } from "../../data/monthlyChecks";
import { QA_ITEMS, QA_RESULT_LABELS } from "../../data/qaAudit";
import { DEFAULT_OPERATING_RULES, RULE_BY_KEY } from "../../data/rules";
import { READINESS_VERDICT_LABELS } from "../../data/staffReadiness";
import { parseRouteHash, routeHash, breadcrumbTrail } from "../../navigation/routes";
import { SCORE_LABELS } from "../scores/scoreModel";
import {
  DEFAULT_TRAINING_HOUR_RULES,
  IN_RATIO_MIN_HM_HOURS,
  IN_RATIO_MIN_HOURS,
  TRAINING_LINE_MAX_HOURS,
} from "../training/gate";
import {
  GUIDE_ANCHORS,
  PART_HEADINGS,
  SCORES_GUIDE_PAGE,
  criticalQaItems,
  guideFactsFrom,
  guideSectionForScore,
  houseSurfaceWording,
  renderedAnchors,
  scoreCardWording,
  scoresGuideHref,
  scoresGuideSections,
  type GuideSection,
} from "./scoresGuide";

const text = (section: GuideSection): string =>
  [
    section.lead,
    section.seenOn,
    ...section.parts.flatMap((p) => p.lines),
    ...section.quotes.map((q) => q.text),
    ...section.terms.flatMap((t) => [t.term, t.meaning]),
    ...(section.lists ?? []).flatMap((l) => [l.title, ...l.items]),
    ...(section.children ?? []).map(text),
  ].join("\n");

const byId = (id: string) => {
  const all = scoresGuideSections().flatMap((s) => [s, ...(s.children ?? [])]);
  const found = all.find((s) => s.id === id);
  assert.ok(found, `no section ${id}`);
  return found;
};

test("the guide covers every required score, each answering the four questions", () => {
  const sections = scoresGuideSections();
  assert.deepEqual(
    sections.map((s) => s.id),
    ["readiness", "training", "dashboard", "house", "qa-audit", "points"],
  );
  assert.deepEqual(sections[2].children?.map((c) => c.id), ["agency", "dmh", "qa"]);
  for (const id of ["readiness", "training", "agency", "dmh", "qa", "house", "qa-audit", "points"]) {
    const kinds = byId(id).parts.map((p) => p.kind);
    for (const kind of Object.keys(PART_HEADINGS)) {
      assert.ok(kinds.includes(kind as never), `${id} lacks "${PART_HEADINGS[kind as keyof typeof PART_HEADINGS]}"`);
    }
  }
});

test("every anchor is rendered once and every href round-trips through the router", () => {
  const anchors = renderedAnchors(scoresGuideSections());
  assert.equal(new Set(anchors).size, anchors.length);
  for (const [id, anchor] of Object.entries(GUIDE_ANCHORS)) {
    assert.ok(anchors.includes(anchor), `${id} anchor ${anchor} is not rendered`);
    assert.deepEqual(parseRouteHash(scoresGuideHref(id as keyof typeof GUIDE_ANCHORS)), {
      page: SCORES_GUIDE_PAGE,
      anchor,
    });
  }
  assert.equal(routeHash({ page: SCORES_GUIDE_PAGE }), "#/scores");
  assert.deepEqual(parseRouteHash("#/scores"), { page: SCORES_GUIDE_PAGE, anchor: undefined });
  for (const kind of ["agency", "dmh", "qa"] as const) {
    assert.ok(GUIDE_ANCHORS[guideSectionForScore(kind)]);
  }
});

test("the guide sits under the Employee Hub in the breadcrumb", () => {
  const trail = breadcrumbTrail({
    page: SCORES_GUIDE_PAGE,
    groupOf: () => null,
    isCategory: false,
    personName: null,
    chartFrom: null,
    siteName: () => null,
    detailSiteId: null,
  });
  assert.deepEqual(trail, [{ label: "Employee Hub", page: "Employee Hub" }, { label: "Scores & what they mean" }]);
});

test("training hours: own section, figures from the training gate, HM hours inside the total", () => {
  assert.equal(IN_RATIO_MIN_HOURS, 20);
  assert.equal(IN_RATIO_MIN_HM_HOURS, 8);
  assert.equal(RULE_BY_KEY.get("training.in_ratio_min_hours")?.platformDefault, IN_RATIO_MIN_HOURS);
  assert.equal(RULE_BY_KEY.get("training.in_ratio_min_hm_hours")?.platformDefault, IN_RATIO_MIN_HM_HOURS);
  const training = byId("training");
  assert.equal(training.anchor, GUIDE_ANCHORS.training);
  assert.equal(training.anchor, "scores-training");
  assert.equal(training.title, "Training hours");
  const standard = text(training);
  // The settled wording, with the gate's own constants.
  assert.ok(
    standard.includes(
      `Your agency sets the training hours: ${IN_RATIO_MIN_HOURS} hours in total, with at least ${IN_RATIO_MIN_HM_HOURS} of those alongside the House Manager.`,
    ),
  );
  assert.match(standard, new RegExp(`House Manager hours are part of the ${IN_RATIO_MIN_HOURS}, never on top`));
  assert.match(standard, new RegExp(`at most ${TRAINING_LINE_MAX_HOURS} hours`));
  assert.match(standard, /Training hours: X of 20 required/);
  // The hours no longer sit as bullets inside Ready to work; it points here instead.
  const readiness = text(byId("readiness"));
  assert.doesNotMatch(readiness, /alongside the House Manager/);
  assert.match(readiness, /see Training hours below/);
  for (const label of Object.values(READINESS_VERDICT_LABELS)) assert.ok(readiness.includes(label));
  // Figures follow the rule values: 24 hours (10 with the HM) reads 24.
  const agency = scoresGuideSections(guideFactsFrom(DEFAULT_OPERATING_RULES, { minHours: 24, minHmHours: 10 }))[1];
  assert.match(text(agency), /24 hours in total, with at least 10 of those/);
  assert.match(text(agency), /Training hours: X of 24 required/);
  assert.doesNotMatch(text(agency), /20 hours/);
  // Same clamp as trainingHourRulesFrom: HM hours can never exceed the total.
  assert.equal(guideFactsFrom(DEFAULT_OPERATING_RULES, { minHours: 6, minHmHours: 8 }).minHmHours, 6);
  assert.deepEqual(guideFactsFrom().minHours, DEFAULT_TRAINING_HOUR_RULES.minHours);
  assert.deepEqual(guideFactsFrom().minHmHours, DEFAULT_TRAINING_HOUR_RULES.minHmHours);
});

test("dashboard cards: the about lines and basis wording are the cards' own", () => {
  for (const kind of ["agency", "dmh", "qa"] as const) {
    const section = byId(kind);
    assert.equal(section.title, SCORE_LABELS[kind].title);
    assert.equal(section.lead, SCORE_LABELS[kind].about);
    assert.equal(section.quotes[0].text, scoreCardWording(kind));
  }
  assert.equal(
    scoreCardWording("agency"),
    "6 of 8 agency items in place (75%). 1 due again soon. 1 due or awaiting review count as not yet in place. 1 missing or overdue.",
  );
  assert.equal(scoreCardWording("qa"), "7 of 8 QA items in place (88%). 1 marked not available.");
  assert.match(text(byId("dmh")), new RegExp(`standard: the ${MONTHLY_DUE_DAY}th`));
});

test("house score: quotes the surface's own basis and scope sentence (PR #422 one pool)", () => {
  const wording = houseSurfaceWording();
  assert.equal(
    wording.basis,
    "7 of 10 requirements and consents complete (70%). 1 waiting for review counts as not yet complete.",
  );
  assert.equal(
    wording.explanation,
    "Requirements and consents in this scope, scored together, including items waiting for review. Monthly checks, staff binders, and DMH readiness have separate populations.",
  );
  const house = byId("house");
  assert.deepEqual(house.quotes.map((q) => q.text), [wording.basis, wording.explanation]);
  assert.match(text(house), /Every active requirement for the house counts/);
});

test("QA audit: answer words, Excluded and the critical items trace to the audit module", () => {
  const qa = text(byId("qa-audit"));
  for (const label of Object.values(QA_RESULT_LABELS)) assert.ok(qa.includes(label), label);
  assert.match(qa, /Score = Pass ÷ \(Pass \+ Fail\)/);
  assert.match(qa, /Excluded = every other item/);
  const critical = QA_ITEMS.filter((i) => i.critical).map((i) => i.text);
  assert.equal(critical.length, 6);
  assert.deepEqual(criticalQaItems(), critical);
  for (const item of critical) assert.ok(qa.includes(item), item);
});

test("points: every amount is the operating rule's", () => {
  const r = DEFAULT_OPERATING_RULES;
  assert.equal(RULE_BY_KEY.get("accountability.points_per_late_item")?.platformDefault, r.pointsPerLateItem);
  assert.equal(RULE_BY_KEY.get("accountability.writeup_threshold")?.platformDefault, r.writeupThreshold);
  const points = text(byId("points"));
  assert.match(points, new RegExp(`lose ${r.pointsPerLateItem} point for a late shift note: saved more than ${r.noteGraceMinutes} minutes`));
  assert.match(points, new RegExp(`more than ${r.lateRecordingAfterHours} hours after the dose's window closes`));
  assert.match(points, new RegExp(`more than ${r.lateClockInMinutes} minutes after your scheduled start`));
  assert.match(points, new RegExp(`At −${r.writeupThreshold}, a write-up is flagged`));
  assert.match(points, new RegExp(`within ${r.disputeWindowDays} days`));
  assert.match(points, /−5, −8 and −9/);
  assert.match(points, new RegExp(`up to ${r.recognitionMonthlyCap} recognition points`));
  assert.match(points, /balance returns to 0/);
  // An agency with no reset says so instead.
  const noReset = scoresGuideSections(guideFactsFrom({ ...r, resetAfterWriteup: false, pointsPerLateItem: 2 }))[5];
  assert.match(text(noReset), /keeps the balance after a write-up/);
  assert.match(text(noReset), /lose 2 points for a late clock-in/);
});

test("plain language: no line runs past 60 words", () => {
  for (const section of scoresGuideSections()) {
    for (const line of text(section).split("\n")) {
      assert.ok(line.split(/\s+/).length <= 60, `too long: ${line.slice(0, 80)}…`);
    }
  }
});
