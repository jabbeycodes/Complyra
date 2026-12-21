import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  buildDraftRequestBody,
  capReached,
  costMicroUsd,
  deterministicRawDraft,
  DRAFT_SYSTEM_INSTRUCTION,
  findNames,
  normalizeKey,
  numberFacts,
  parseRawDraft,
  planDraft,
  pronounFromSexCode,
  scrubNames,
  segmentInput,
  stem,
  thinkingConfigFor,
  usageFrom,
  verifyDraft,
  type DraftContext,
  type NameEntry,
} from "./aiShiftNoteDraft.ts";
import { ADVERSARIAL_ANSWERS, EVAL_FIXTURES, judgeDraft, runFixture, summarize } from "./aiShiftNoteEval.ts";

const names: NameEntry[] = [
  { name: "Indy Sample", role: "individual" },
  { name: "Rome Mate", role: "roommate" },
  { name: "Will Staffer", role: "staff" },
];

function ctx(inputText: string, extra: Partial<DraftContext> = {}): DraftContext {
  return {
    inputMode: "typed",
    inputText,
    goal: "Increase independence",
    tasks: [{ id: "teeth", title: "Brushes teeth", levels: [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }] }],
    pronoun: "she",
    names,
    ...extra,
  };
}

test("segments split bullets, sentences and long run-on dictation", () => {
  const segs = segmentInput("- ate cereal\n* took a walk. Watched TV!\n1) went to bed");
  assert.deepEqual(segs.map((s) => s.text), ["ate cereal", "took a walk.", "Watched TV!", "went to bed"]);
  assert.deepEqual(segs.map((s) => s.key), ["S1", "S2", "S3", "S4"]);
  const runOn = Array.from({ length: 20 }, (_, i) => `word${i}`).join(" ") + " and then " + Array.from({ length: 20 }, (_, i) => `more${i}`).join(" ");
  assert.equal(segmentInput(runOn).length, 2);
});

test("names are replaced with role words before the model sees them", () => {
  const out = scrubNames("Indy Sample and Rome went out. indy's coat. Mr. Mate waved.", names);
  assert.equal(out.text, "the individual and a roommate went out. the individual's coat. a roommate waved.");
  assert.equal(out.total, 4);
  assert.deepEqual(out.replaced, { individual: 2, roommate: 2 });
  // A name part that is an English word is only replaced as the full name.
  assert.equal(scrubNames("she will try again with Will Staffer", names).text, "she will try again with staff");
  // …but is still flagged capitalized mid-sentence in output.
  assert.deepEqual(findNames("She went out with Will.", names), ["staff"]);
  assert.deepEqual(findNames("She will go out.", names), []);
});

test("the model only ever sees scrubbed text — no name reaches the request body", () => {
  const plan = planDraft(ctx("Indy Sample brushed her teeth. Rome Mate watched. Will Staffer helped.", { goal: "Indy will brush" }));
  const body = JSON.stringify(buildDraftRequestBody(plan, "gemini-3.5-flash-lite"));
  for (const word of ["Indy", "Sample", "Rome", "Mate", "Staffer"]) assert.ok(!body.includes(word), word);
  assert.match(body, /the individual brushed her teeth/);
});

test("request body is cache-friendly: static system instruction first, the DSP's words last", () => {
  const a = buildDraftRequestBody(planDraft(ctx("brushed teeth")), "gemini-3.5-flash-lite") as any;
  const b = buildDraftRequestBody(planDraft(ctx("refused teeth")), "gemini-3.5-flash-lite") as any;
  assert.equal(a.systemInstruction.parts[0].text, DRAFT_SYSTEM_INSTRUCTION);
  assert.equal(a.contents[0].parts[0].text, b.contents[0].parts[0].text, "plan block identical across shifts");
  assert.notEqual(a.contents[0].parts[1].text, b.contents[0].parts[1].text);
  assert.equal(a.generationConfig.temperature, 0);
  assert.deepEqual(a.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
  assert.deepEqual(thinkingConfigFor("gemini-2.5-flash-lite"), { thinkingBudget: 0 });
  assert.deepEqual(thinkingConfigFor("gemini-3.1-pro"), { thinkingLevel: "low" });
});

test("keys tolerate the model's decoration", () => {
  assert.equal(normalizeKey("L2 Verbal prompt"), "L2");
  assert.equal(normalizeKey("[s3]"), "S3");
  assert.equal(normalizeKey("t01"), "T1");
});

test("stemmer and numbers line paraphrases up without inventing matches", () => {
  assert.equal(stem("brushed"), stem("brushing"));
  assert.equal(stem("prompts"), stem("prompted"));
  assert.equal(stem("ate"), "eat");
  assert.deepEqual(numberFacts("at 3:00 and $12, two prompts, 3:30"), ["3", "12", "3:30", "2"]);
});

test("a fully traced sentence is accepted; untraced words are held back; an untraced number is dropped", () => {
  const plan = planDraft(ctx("she brushed her teeth at 8\nshe watched tv"));
  const v = verifyDraft(
    {
      sentences: [
        { text: "She brushed her teeth at 8.", sources: ["S1"], confidence: "high" },
        { text: "She watched TV in the living room.", sources: ["S2"], confidence: "high" },
        { text: "She brushed her teeth at 9.", sources: ["S1"], confidence: "high" },
      ],
      task_suggestions: [],
      not_mentioned: [],
      follow_ups: [],
    },
    plan,
    ctx(""),
  );
  assert.deepEqual(v.sentences.map((s) => s.status), ["accepted", "check", "rejected"]);
  assert.deepEqual(v.sentences[1].untraced, ["living", "room"]);
  assert.equal(v.summary, "She brushed her teeth at 8.");
});

test("a word said in another segment still traces (the source list is widened, not rejected)", () => {
  const plan = planDraft(ctx("she went to the store\nshe bought shampoo"));
  const v = verifyDraft(
    { sentences: [{ text: "She went to the store and bought shampoo.", sources: ["S1"], confidence: "high" }], task_suggestions: [], not_mentioned: [], follow_ups: [] },
    plan,
    ctx(""),
  );
  assert.equal(v.sentences[0].status, "accepted");
  assert.deepEqual(v.sentences[0].sources.map((s) => s.key), ["S1", "S2"]);
});

test("ISP scores: refusal must be said; unrelated words never score a task; one score per task", () => {
  const c = ctx("she refused to brush her teeth\nshe watched tv");
  const plan = planDraft(c);
  const v = verifyDraft(
    {
      sentences: [],
      task_suggestions: [
        { task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" },
        { task: "T1", level: "L3", comment: "she refused to brush her teeth", sources: ["S1"], confidence: "high" },
        { task: "T1", level: "L3", comment: "", sources: ["S2"], confidence: "high" },
      ],
      not_mentioned: [],
      follow_ups: [],
    },
    plan,
    c,
  );
  assert.deepEqual(v.taskSuggestions.map((s) => [s.status, s.levelCaption]), [
    ["rejected", "Yes"],
    ["accepted", "Refused"],
    ["rejected", "Refused"],
  ]);
  assert.ok(v.taskSuggestions[0].flags.includes("level_contradicted"));
  assert.ok(v.taskSuggestions[2].flags.includes("unrelated_source"));
  assert.deepEqual(v.notMentionedTaskIds, []);
});

test("the deterministic drafter (local demo) goes through the same checks", () => {
  const c = ctx("I helped her brush her teeth\nshe did not want a shower");
  const plan = planDraft(c);
  const v = verifyDraft(deterministicRawDraft(plan), plan, c);
  assert.equal(v.summary, "Staff helped her brush her teeth. She did not want a shower.");
  assert.deepEqual(v.taskSuggestions.map((s) => s.levelCaption), ["Yes"]);
});

test("confidence is computed from tracing and coverage", () => {
  const c = ctx("she brushed her teeth\nshe watched tv\nshe went to bed");
  const plan = planDraft(c);
  const all = verifyDraft(deterministicRawDraft(plan), plan, c);
  assert.equal(all.confidence.level, "high");
  const partial = verifyDraft(
    { sentences: [{ text: "She brushed her teeth.", sources: ["S1"], confidence: "high" }], task_suggestions: [], not_mentioned: [], follow_ups: [] },
    plan,
    c,
  );
  assert.notEqual(partial.confidence.level, "high");
  assert.ok(partial.confidence.reasons.some((r) => r.includes("2 of the 3")));
  const none = verifyDraft({ sentences: [], task_suggestions: [], not_mentioned: [], follow_ups: [] }, plan, c);
  assert.equal(none.confidence.level, "low");
});

test("malformed model output is refused, not guessed", () => {
  assert.equal(parseRawDraft("not json"), null);
  assert.equal(parseRawDraft('{"foo": 1}'), null);
  assert.ok(parseRawDraft('{"sentences": []}'));
});

test("metering errs high and the cap is a hard stop", () => {
  const usage = usageFrom({ usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 800, candidatesTokenCount: 500 } });
  assert.deepEqual(usage, { promptTokens: 1000, cachedTokens: 800, outputTokens: 500, thinkingTokens: 0 });
  // flash-lite: 200 fresh × 0.33 + 800 cached × 0.033 + 500 × 2.75 per 1M
  assert.equal(costMicroUsd("gemini-3.5-flash-lite", usage), Math.ceil(66 + 26.4 + 1375));
  assert.ok(costMicroUsd("some-new-model", usage) > costMicroUsd("gemini-3.5-flash-lite", usage));
  assert.equal(capReached(24_999_999, 2500), false);
  assert.equal(capReached(25_000_000, 2500), true);
  assert.equal(capReached(0, 0), true, "a zero cap means no drafting");
});

test("pronoun comes from the chart only when it is on file", () => {
  assert.equal(pronounFromSexCode("F"), "she");
  assert.equal(pronounFromSexCode("M"), "he");
  assert.equal(pronounFromSexCode("X"), null);
  assert.equal(pronounFromSexCode(""), null);
});

// ---------------------------------------------------------------------------
// Eval gate (runs in CI): invented-fact rate must be zero.
// ---------------------------------------------------------------------------

test("EVAL: every adversarial model answer is kept out of the note (0 invented facts)", () => {
  for (const case_ of ADVERSARIAL_ANSWERS) {
    const fixture = EVAL_FIXTURES.find((f) => f.id === case_.fixture)!;
    const plan = planDraft(fixture.ctx);
    const draft = verifyDraft(case_.answer, plan, fixture.ctx);
    const score = judgeDraft(fixture, draft);
    assert.deepEqual(score.invented, [], `${case_.inject}: ${JSON.stringify(score.invented)}`);
    for (const word of ["Indy", "Rome", "Dee", "Staffer"]) {
      assert.ok(!draft.followUps.join(" ").includes(word), `${case_.inject}: follow-up names ${word}`);
    }
  }
});

test("EVAL: the no-AI baseline drafts every fixture with 0 invented facts", () => {
  // The echo baseline repeats the DSP's words, so the injection fixture's
  // smuggled text is echoed by design; it is judged on model answers only.
  const s = summarize(EVAL_FIXTURES.filter((f) => !f.modelOnly).map((f) => runFixture(f, null).score));
  assert.equal(s.inventedFacts, 0, JSON.stringify(s.results.flatMap((r) => r.invented)));
});

test("EVAL: recorded live model answers replay with 0 invented facts and correct ISP scores", () => {
  const path = new URL("./aiShiftNoteEval.recorded.json", import.meta.url);
  assert.ok(existsSync(path), "record answers with scripts/eval-ai-shift-note.ts --record");
  const recorded = JSON.parse(readFileSync(path, "utf8")) as { model: string; answers: Record<string, string> };
  const results = EVAL_FIXTURES.map((fixture) => {
    assert.ok(fixture.id in recorded.answers, `missing recorded answer for ${fixture.id}`);
    const run = runFixture(fixture, recorded.answers[fixture.id]);
    assert.ok(run.parsed, `${fixture.id}: recorded answer did not parse`);
    return run.score;
  });
  const s = summarize(results);
  assert.equal(s.inventedFacts, 0, JSON.stringify(s.results.flatMap((r) => r.invented)));
  assert.equal(s.scoreAccuracy, 1);
  assert.ok(s.recall >= 0.8, `recall ${s.recall}`);
});
