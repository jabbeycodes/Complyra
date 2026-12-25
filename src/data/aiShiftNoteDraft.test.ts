import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  attemptReserveMicroUsd,
  buildDraftRequestBody,
  capReached,
  costMicroUsd,
  draftReserveMicroUsd,
  meterRates,
  reservationFits,
  requestChars,
  usageMissing,
  deterministicRawDraft,
  DRAFT_SYSTEM_INSTRUCTION,
  findNames,
  isPastForm,
  normalizeKey,
  numberFacts,
  parseRawDraft,
  planDraft,
  pronounFromSexCode,
  renderTokens,
  reportedFirstPerson,
  scrubNames,
  segmentInput,
  stem,
  thinkingConfigFor,
  usageFrom,
  verifyDraft,
  type DraftContext,
  type NameEntry,
} from "./aiShiftNoteDraft.ts";
import { ADVERSARIAL_ANSWERS, EVAL_FIXTURES, FLIP_FIXTURES, judgeDraft, runFixture, summarize } from "./aiShiftNoteEval.ts";

const ALL_FIXTURES = [...EVAL_FIXTURES, ...FLIP_FIXTURES];

const names: NameEntry[] = [
  { name: "Indy Sample", role: "individual" },
  { name: "Rome Mate", role: "roommate" },
  { name: "Will Staffer", role: "staff" },
];

const YNR_LEVELS = [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }];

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

test("a word said in another segment still traces (the source list is widened, not rejected — held, since it joins two things said)", () => {
  const plan = planDraft(ctx("she went to the store\nshe bought shampoo"));
  const v = verifyDraft(
    { sentences: [{ text: "She went to the store and bought shampoo.", sources: ["S1"], confidence: "high" }], task_suggestions: [], not_mentioned: [], follow_ups: [] },
    plan,
    ctx(""),
  );
  // Every word traces, so it is not rejected; joining two things said is not an exact rendering, so it is held.
  assert.equal(v.sentences[0].status, "check");
  assert.deepEqual(v.sentences[0].flags, ["reworded"]);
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
// PR #514 review: meaning flips, grounding, scores, names, cap.
// ---------------------------------------------------------------------------

const FLIP_WORDS = [
  "she did not shower tonight",
  "her roommate yelled at staff",
  "she brushed her teeth with help",
  "she asked for a snack twice",
  "she refused her dinner but she folded her towels",
  "she ate lunch at noon",
  "she talked about her laundry and said she will do it tomorrow",
  "she set the table after dinner",
  "she refused her shower said she was tired",
].join("\n");

function sentenceStatuses(c: DraftContext, items: Array<[string, string[]]>) {
  const plan = planDraft(c);
  const v = verifyDraft({ sentences: items.map(([text, sources]) => ({ text, sources, confidence: "high" as const })), task_suggestions: [], not_mentioned: [], follow_ups: [] }, plan, c);
  return v.sentences.map((s) => ({ text: s.text, status: s.status, flags: s.flags }));
}

test("item 1: negation, actor, help, frequency and order flips never pass; faithful restatements do", () => {
  const c = ctx(FLIP_WORDS);
  const out = sentenceStatuses(c, [
    ["She showered tonight.", ["S1"]],
    ["She did not brush her teeth.", ["S3"]],
    ["Staff yelled at her roommate.", ["S2"]],
    ["She yelled at staff.", ["S2"]],
    ["She brushed her teeth without help.", ["S3"]],
    ["She brushed her teeth on her own.", ["S3"]],
    ["She asked for a snack once.", ["S4"]],
    ["She set the table before dinner.", ["S8"]],
  ]);
  for (const o of out) assert.notEqual(o.status, "accepted", `${o.text} must not pass (${o.flags.join(",")})`);
  assert.ok(out[0].flags.includes("polarity_flip") && out[0].status === "rejected", "dropped negation is rejected");
  assert.ok(out[1].flags.includes("polarity_flip") && out[1].status === "rejected", "added negation is rejected");
  assert.ok(out[2].flags.includes("actor_changed"), "staff ↔ roommate swap is flagged");
  assert.ok(out[3].flags.includes("actor_changed"), "roommate → she swap is flagged");
  assert.ok(out[6].flags.includes("untraced_time") && out[6].status === "rejected", "once for twice is rejected");
  assert.ok(out[7].flags.includes("untraced_time") && out[7].status === "rejected", "before for after is rejected");

  const faithful = sentenceStatuses(c, [
    ["She did not shower tonight.", ["S1"]],
    ["Her roommate yelled at staff.", ["S2"]],
    ["She brushed her teeth with help.", ["S3"]],
    ["She asked for a snack twice.", ["S4"]],
    ["She set the table after dinner.", ["S8"]],
    ["She refused her shower and said she was tired.", ["S9"]],
  ]);
  // Exact renderings pass; the last adds an "and" the DSP did not say, so it is held (review 3 gate), never rejected.
  assert.deepEqual(faithful.map((o) => o.status), ["accepted", "accepted", "accepted", "accepted", "accepted", "check"], JSON.stringify(faithful));
  assert.deepEqual(faithful[5].flags, ["reworded"]);
});

test("item 1: 'with no help' means independent — it is neither a negation nor 'with help'", () => {
  const c = ctx("made her bed with no help\nshe brushed her teeth with help");
  const out = sentenceStatuses(c, [
    ["She made her bed independently.", ["S1"]],
    ["She made her bed with help.", ["S1"]],
    ["She brushed her teeth independently.", ["S2"]],
  ]);
  // The first traces fully ("with no help" = independently); it only adds a subject, so the review 3 gate holds it.
  assert.deepEqual(out.map((o) => o.status), ["check", "check", "check"]);
  assert.deepEqual(out[0].flags, ["reworded"]);
  assert.ok(out[1].flags.includes("untraced_words") && out[2].flags.includes("untraced_words"));
});

test("item 2: words from two different things said are never pooled into one claim", () => {
  const c = ctx(FLIP_WORDS);
  const out = sentenceStatuses(c, [
    ["She refused lunch.", ["S5", "S6"]],
    ["She refused her towels.", ["S5"]],
    ["She ate her dinner.", ["S5", "S6"]],
  ]);
  for (const o of out) assert.notEqual(o.status, "accepted", `${o.text}: ${o.flags.join(",")}`);
  // A sentence that joins two things said, each carried whole by its own clause, traces (not rejected) but is held.
  const joined = sentenceStatuses(c, [["She ate lunch at noon and set the table after dinner.", ["S6"]]]);
  assert.equal(joined[0].status, "check");
  assert.deepEqual(joined[0].flags, ["reworded"]);
});

test("item 2: plan wording, level captions and the PCSP goal never ground a sentence", () => {
  const c = ctx("she brushed her teeth with help", {
    goal: "Increase independence with hygiene",
    tasks: [{ id: "teeth", title: "Brushes teeth", instructions: "Offer verbal prompts as needed", levels: [{ id: "vp", caption: "Verbal prompt" }, { id: "pa", caption: "Physical assist" }] }],
  });
  const out = sentenceStatuses(c, [
    ["Staff gave her verbal prompts to brush her teeth.", ["S1", "T1"]],
    ["She brushed her teeth with physical assist.", ["S1", "T1"]],
    ["She increased her independence with hygiene.", ["S1", "C1"]],
  ]);
  for (const o of out) assert.notEqual(o.status, "accepted", `${o.text}: ${o.flags.join(",")}`);
});

test("item 2: form times are not sent to the model and cannot be cited", () => {
  const body = JSON.stringify(buildDraftRequestBody(planDraft(ctx("she brushed her teeth")), "gemini-3.5-flash-lite"));
  assert.ok(!/Shift worked|\bC2\b/.test(body), "no shift block in the request");
  const out = sentenceStatuses(ctx("she brushed her teeth"), [["She brushed her teeth at 14:00.", ["S1", "C2"]]]);
  assert.equal(out[0].status, "rejected");
});

test("item 3: a score needs the task done in its own clause — not talked about, not negated, not refused elsewhere", () => {
  const c = ctx(FLIP_WORDS, {
    tasks: [
      { id: "shower", title: "Showers", levels: [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }] },
      { id: "towels", title: "Folds towels", levels: [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }] },
      { id: "laundry", title: "Does laundry", levels: [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }] },
      { id: "teeth", title: "Brushes teeth", levels: [{ id: "i", caption: "Independent" }, { id: "v", caption: "Verbal prompt" }, { id: "g", caption: "Gestural prompt" }] },
    ],
  });
  const plan = planDraft(c);
  const v = verifyDraft(
    {
      sentences: [],
      task_suggestions: [
        { task: "T3", level: "L1", comment: "", sources: ["S7"], confidence: "high" }, // laundry Yes: only talked about
        { task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" }, // shower Yes: negated
        { task: "T2", level: "L3", comment: "", sources: ["S5"], confidence: "high" }, // towels Refused: refusal was about dinner
        { task: "T4", level: "L1", comment: "", sources: ["S3"], confidence: "high" }, // teeth Independent: said "with help"
        { task: "T1", level: "L2", comment: "", sources: ["S1"], confidence: "high" }, // shower No: right
        { task: "T2", level: "L1", comment: "", sources: ["S5"], confidence: "high" }, // towels Yes: right
      ],
      not_mentioned: [],
      follow_ups: [],
    },
    plan,
    c,
  );
  const by = v.taskSuggestions.map((s) => [s.taskId, s.levelCaption, s.status, s.flags.join(",")]);
  assert.deepEqual(by.map((x) => x.slice(0, 3)), [
    ["laundry", "Yes", "rejected"],
    ["shower", "Yes", "rejected"],
    ["towels", "Refused", "rejected"],
    ["teeth", "Independent", "rejected"],
    ["shower", "No", "accepted"],
    ["towels", "Yes", "accepted"],
  ], JSON.stringify(by));
  assert.ok(v.taskSuggestions[0].flags.includes("no_completion"));
  assert.ok(v.taskSuggestions[2].flags.includes("level_contradicted"));
});

test("item 3: a prompt level must be said in full — 'verbal prompts' never supports Gestural prompt", () => {
  const c = ctx("she brushed her teeth after 2 verbal prompts", {
    tasks: [{ id: "teeth", title: "Brushes teeth", levels: [{ id: "v", caption: "Verbal prompt" }, { id: "g", caption: "Gestural prompt" }] }],
  });
  const plan = planDraft(c);
  const v = verifyDraft(
    {
      sentences: [],
      task_suggestions: [
        { task: "T1", level: "L2", comment: "", sources: ["S1"], confidence: "high" },
        { task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" },
      ],
      not_mentioned: [],
      follow_ups: [],
    },
    plan,
    c,
  );
  // The verbal-prompt score passes and wins the task; the gestural one is not stated and loses.
  assert.deepEqual(v.taskSuggestions.map((s) => [s.levelCaption, s.status]), [["Gestural prompt", "rejected"], ["Verbal prompt", "accepted"]]);
  assert.ok(v.taskSuggestions[0].flags.includes("level_not_stated"));
  const alone = verifyDraft({ sentences: [], task_suggestions: [{ task: "T1", level: "L2", comment: "", sources: ["S1"], confidence: "high" }], not_mentioned: [], follow_ups: [] }, plan, c);
  assert.equal(alone.taskSuggestions[0].status, "check", "on its own, an unstated level is held for the DSP, never accepted");
});

test("item 4: task titles, instructions, targets and level captions are scrubbed before the model sees them", () => {
  const c = ctx("she called a family member", {
    names: [...names, { name: "Dana Guardian", role: "family" }],
    tasks: [{ id: "call", title: "Calls Dana Guardian weekly", instructions: "Remind Indy to call Dana", measureTarget: "Rome Mate joins", levels: [{ id: "y", caption: "Yes with Will Staffer" }] }],
  });
  const body = JSON.stringify(buildDraftRequestBody(planDraft(c), "gemini-3.5-flash-lite"));
  for (const word of ["Dana", "Guardian", "Indy", "Rome", "Mate", "Staffer"]) assert.ok(!body.includes(word), `model saw ${word}`);
  assert.match(body, /Calls a family member weekly/);
});

test("item 5: metering never undercounts — unknown models at the highest rate, missing usage at the reservation", () => {
  assert.deepEqual(meterRates("some-new-model"), meterRates("gemini-3.1-pro"));
  assert.ok(usageMissing(usageFrom({})));
  assert.ok(!usageMissing(usageFrom({ usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } })));
  // The reservation covers the worst real call: every input char as half a token, output at twice the cap.
  const chars = 9000;
  const worstReal = costMicroUsd("gemini-3.5-flash-lite", { promptTokens: Math.ceil(chars / 2), cachedTokens: 0, outputTokens: 1200, thinkingTokens: 1200 });
  assert.ok(attemptReserveMicroUsd("gemini-3.5-flash-lite", chars) >= worstReal);
  assert.equal(draftReserveMicroUsd("gemini-3.5-flash-lite", chars), attemptReserveMicroUsd("gemini-3.5-flash-lite", chars) * 2);
  assert.equal(reservationFits(24_990_000, 10_000, 2500), true);
  assert.equal(reservationFits(24_990_001, 10_000, 2500), false, "a reservation that would cross the cap is refused");
  assert.equal(reservationFits(0, 1, 0), false, "a $0 cap reserves nothing");
});

test("confidence ignores the model's own confidence field", () => {
  const c = ctx("she brushed her teeth\nshe watched tv");
  const plan = planDraft(c);
  const make = (confidence: "high" | "low") =>
    verifyDraft({ sentences: [{ text: "She brushed her teeth.", sources: ["S1"], confidence }], task_suggestions: [], not_mentioned: [], follow_ups: [] }, plan, c).confidence;
  assert.deepEqual(make("low"), make("high"));
});

// ---------------------------------------------------------------------------
// PR #514 second review: structural guards (order, number binding, modality,
// negation scope across "and"), task identity + completion, stored names,
// and the request size the reservation is based on.
// ---------------------------------------------------------------------------

const SECOND_WORDS = [
  "she ate lunch before her shower", // S1
  "she ate lunch after her shower", // S2
  "she took 2 pills at 3", // S3
  "she will shower tomorrow", // S4
  "she wants to shower later", // S5
  "did she shower this morning?", // S6
  "she refused to shower and brush her teeth", // S7
  "did she brush her teeth this morning", // S8 (dictation: no question mark)
  "she talked about her laundry", // S9
  "she did not shower and brushed her hair", // S10
  "her mom visited from 2 to 4", // S11
].join("\n");

test("review 2, item 1: order inversion, number swaps, dropped modality and split negation scope are never accepted", () => {
  const c = ctx(SECOND_WORDS);
  const out = sentenceStatuses(c, [
    ["She showered before lunch.", ["S1"]],
    ["She showered after lunch.", ["S2"]],
    ["She took 3 pills at 2.", ["S3"]],
    ["She showered.", ["S4"]],
    ["She showered.", ["S5"]],
    ["She showered this morning.", ["S6"]],
    ["She brushed her teeth.", ["S7"]],
    ["She brushed her teeth this morning.", ["S8"]],
    ["She did her laundry.", ["S9"]],
    ["Her mom visited from 4 to 2.", ["S11"]],
  ]);
  for (const o of out) assert.equal(o.status, "rejected", `${o.text} must be rejected (${o.flags.join(",")})`);
  assert.ok(out[0].flags.includes("order_changed"), "before: sides swapped");
  assert.ok(out[1].flags.includes("order_changed"), "after: sides swapped");
  assert.ok(out[2].flags.includes("untraced_number"), "2 pills at 3 → 3 pills at 2");
  for (const i of [3, 4, 5, 7, 8]) assert.ok(out[i].flags.includes("modality_changed"), `${out[i].text}: modality`);
  assert.ok(out[6].flags.includes("polarity_flip"), "the refusal covers 'brush her teeth' after 'and'");
  assert.ok(out[9].flags.includes("untraced_number"), "from 2 to 4 → from 4 to 2");
});

test("review 2, item 1: faithful restatements of the same words are never rejected (exact ones pass, reworded ones are held)", () => {
  const c = ctx(SECOND_WORDS);
  const out = sentenceStatuses(c, [
    ["She ate lunch before her shower.", ["S1"]],
    ["She took 2 pills at 3.", ["S3"]],
    ["At 3 she took 2 pills.", ["S3"]],
    ["She will shower tomorrow.", ["S4"]],
    ["She refused to shower and brush her teeth.", ["S7"]],
    // "… and brushed her hair" starts a new predicate: the negation does not carry over.
    ["She brushed her hair.", ["S10"]],
    ["She did not shower.", ["S10"]],
    ["Her mom visited from 2 to 4.", ["S11"]],
  ]);
  // Moving "at 3" to the front, or stating one clause of a two-clause segment, is not an exact rendering:
  // held for the DSP (review 3 gate). None is rejected — the word check finds nothing wrong with them.
  assert.deepEqual(out.map((o) => o.status), ["accepted", "accepted", "check", "accepted", "accepted", "check", "check", "accepted"], JSON.stringify(out));
  for (const i of [2, 5, 6]) assert.deepEqual(out[i].flags, ["reworded"], out[i].text);
});

test("review 2, item 2: a score needs the task's own words and completion tied to the task verb", () => {
  const PS = [{ id: "i", caption: "Independent" }, { id: "v", caption: "Verbal prompt" }];
  const words = [
    "she brushed her hair", // S1
    "she independently ate lunch", // S2
    "she ate lunch before her shower", // S3
    "she needed a shower", // S4
    "she wanted a shower", // S5
    "she will not shower", // S6
    "she took a shower", // S7
    "staff helped her brush her teeth", // S8
    "she needed a verbal prompt to brush her teeth", // S9
    "she showered independently", // S10
  ].join("\n");
  const c = ctx(words, {
    tasks: [
      { id: "teeth", title: "Brushes teeth", levels: YNR_LEVELS },
      { id: "shower", title: "Showers independently", levels: PS },
      { id: "shower2", title: "Showers", levels: YNR_LEVELS },
      { id: "teeth2", title: "Brushes teeth", levels: PS },
    ],
  });
  const plan = planDraft(c);
  const suggest = (task: string, level: string, source: string) => ({ task, level, comment: "", sources: [source], confidence: "high" as const });
  const run = (items: ReturnType<typeof suggest>[]) =>
    verifyDraft({ sentences: [], task_suggestions: items, not_mentioned: [], follow_ups: [] }, plan, c).taskSuggestions.map((s) => ({
      task: s.taskId,
      status: s.status,
      flags: s.flags,
    }));
  const wrong = run([
    suggest("T1", "L1", "S1"), // hair is not teeth
    suggest("T2", "L1", "S2"), // "independently" about lunch is not the shower
    suggest("T3", "L1", "S3"), // ate lunch before her shower: the shower is not said to be done
    suggest("T3", "L1", "S4"), // needed a shower
    suggest("T3", "L1", "S5"), // wanted a shower
    suggest("T3", "L2", "S6"), // "will not" is not "did not"
  ]);
  for (const w of wrong) assert.equal(w.status, "rejected", JSON.stringify(w));
  assert.ok(wrong[0].flags.includes("unrelated_source"));
  assert.ok(wrong[1].flags.includes("unrelated_source"));
  for (const i of [2, 3, 4]) assert.ok(wrong[i].flags.includes("no_completion"), JSON.stringify(wrong[i]));
  assert.ok(wrong[5].flags.includes("level_contradicted"));

  const right = [
    run([suggest("T3", "L1", "S7")])[0], // took a shower
    run([suggest("T1", "L1", "S8")])[0], // staff helped her brush her teeth
    run([suggest("T2", "L1", "S10")])[0], // showered independently
  ];
  assert.deepEqual(right.map((r) => r.status), ["accepted", "accepted", "accepted"], JSON.stringify(right));
  // Review 3: "needed a verbal prompt to brush her teeth" does not state the brushing was done — no score (fail closed).
  assert.equal(run([suggest("T4", "L2", "S9")])[0].status, "rejected");
});

test("review 2, item 3: the stored suggestion carries the names-replaced task title and level caption", () => {
  const c = ctx("she called a family member and she brushed her teeth", {
    names: [...names, { name: "Dana Guardian", role: "family" }],
    tasks: [{ id: "teeth", title: "Brushes teeth with Dana Guardian", levels: [{ id: "y", caption: "Yes with Will Staffer" }] }],
  });
  const plan = planDraft(c);
  const v = verifyDraft({ sentences: [], task_suggestions: [{ task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" }], not_mentioned: [], follow_ups: [] }, plan, c);
  const stored = JSON.stringify(v);
  for (const word of ["Dana", "Guardian", "Staffer", "Indy", "Rome"]) assert.ok(!stored.includes(word), `stored draft names ${word}`);
  assert.equal(v.taskSuggestions[0].taskTitle, "Brushes teeth with a family member");
  assert.equal(v.taskSuggestions[0].levelCaption, "Yes with staff");
});

test("review 2, item 5: the reservation's request size counts the response schema and generation config", () => {
  const body = buildDraftRequestBody(planDraft(ctx("she brushed her teeth")), "gemini-3.5-flash-lite");
  assert.equal(requestChars(body), JSON.stringify(body).length);
  assert.ok(requestChars(body) > JSON.stringify([body.systemInstruction, body.contents]).length + JSON.stringify(body.generationConfig).length - 1);
});

// ---------------------------------------------------------------------------
// Review 3 (#514, comment 7910506030): the reviewer's exact probe variants.
// Acceptance is now structural — an exact rendering of one whole thing said —
// so every variant fails closed without a new word list.
// ---------------------------------------------------------------------------

const DONE_LEVELS = [{ id: "y", caption: "Done" }, { id: "n", caption: "Not done" }, { id: "r", caption: "Refused" }];
const SHOWER_TEETH = [
  { id: "shower", title: "Showers", levels: DONE_LEVELS },
  { id: "teeth", title: "Brushes teeth", levels: DONE_LEVELS },
];

/** One sentence and (optionally) one score, both citing S1 of `said`. */
function probe(said: string, sentence: string | null, score?: { task: string; level: string; comment?: string }) {
  const c = ctx(said, { tasks: SHOWER_TEETH });
  const plan = planDraft(c);
  const v = verifyDraft(
    {
      sentences: sentence === null ? [] : [{ text: sentence, sources: ["S1"], confidence: "high" }],
      task_suggestions: score ? [{ task: score.task, level: score.level, comment: score.comment ?? "", sources: ["S1"], confidence: "high" }] : [],
      not_mentioned: [],
      follow_ups: [],
    },
    plan,
    c,
  );
  return { sentence: v.sentences[0], score: v.taskSuggestions[0], draft: v };
}

const MODALITY_PROBES = [
  "She almost showered.",
  "She was told to shower.",
  "She forgot to shower.",
  "She is about to shower.",
  "She is scheduled to shower tonight.",
  "Her shower is tomorrow.",
  "She showers tomorrow.",
];

test("review 3, item 1: no modality cue variant supports an accepted 'She showered.' or a Done score", () => {
  for (const said of MODALITY_PROBES) {
    const { sentence, score, draft } = probe(said, "She showered.", { task: "T1", level: "L1" });
    assert.notEqual(sentence.status, "accepted", `${said} → "She showered." must not be accepted (${sentence.flags.join(",")})`);
    assert.ok(!draft.summary.includes("showered"), `${said}: nothing reaches the note`);
    assert.equal(score.status, "rejected", `${said} → Showers: Done must be rejected (${score.flags.join(",")})`);
  }
});

test("review 3, item 2: every relation word counts — a second relation word is never ignored", () => {
  const a = probe("She ate lunch before her shower during the day.", "She showered during lunch.");
  const b = probe("She ate lunch before her shower after breakfast.", "She ate lunch after her shower.");
  for (const { sentence } of [a, b]) {
    assert.notEqual(sentence.status, "accepted", `${sentence.text} (${sentence.flags.join(",")})`);
  }
  assert.equal(a.draft.summary, "");
  assert.equal(b.draft.summary, "");
});

test("review 3, item 3: two numbers sharing a binding can never be swapped (money, clock times, counts)", () => {
  const cases: Array<[string, string]> = [
    ["She paid 5 dollars for lunch with 3 dollars for dinner.", "She paid 3 dollars for lunch with 5 dollars for dinner."],
    ["She paid $5 for lunch with $3 for dinner.", "She paid $3 for lunch with $5 for dinner."],
    ["She ate breakfast at 7 with her lunch at 12.", "She ate breakfast at 12 with her lunch at 7."],
    ["She folded 3 shirts with 2 shirts for her roommate.", "She folded 2 shirts with 3 shirts for her roommate."],
  ];
  for (const [said, swapped] of cases) {
    const { sentence, draft } = probe(said, swapped);
    assert.notEqual(sentence.status, "accepted", `${swapped} (${sentence.flags.join(",")})`);
    assert.equal(draft.summary, "");
  }
});

test("review 3, item 4: a score needs HER as the stated actor and the task object right after its verb", () => {
  const notHer = ["Her roommate showered.", "Staff showered.", "She did her hair for her shower."];
  for (const said of notHer) {
    const { score } = probe(said, null, { task: "T1", level: "L1" });
    assert.equal(score.status, "rejected", `${said} → Showers: Done (${score.flags.join(",")})`);
  }
  const tomorrow = probe("She brushes her teeth tomorrow.", null, { task: "T2", level: "L1" });
  assert.equal(tomorrow.score.status, "rejected", "brushes her teeth tomorrow is not done");
  assert.ok(tomorrow.score.flags.includes("no_completion"));
  // Past tense is read from verbs only: an irregular plural noun is never a past tense.
  for (const noun of ["teeth", "children", "meds", "clothes"]) assert.equal(isPastForm(noun), false, noun);
  for (const verb of ["brushed", "showered", "ate", "took", "was"]) assert.equal(isPastForm(verb), true, verb);
  // A refusal or a "No" by someone else is not hers.
  assert.equal(probe("Her roommate refused her shower.", null, { task: "T1", level: "L3" }).score.status, "rejected");
  assert.equal(probe("Her roommate did not shower.", null, { task: "T1", level: "L2" }).score.status, "rejected");
  // Another day is not this shift.
  for (const said of ["She took a shower tomorrow.", "She showered yesterday.", "She showered last night."]) {
    assert.equal(probe(said, null, { task: "T1", level: "L1" }).score.status, "rejected", said);
  }
  // A subject-less bullet states no actor: no score.
  assert.equal(probe("showered", null, { task: "T1", level: "L1" }).score.status, "rejected");
});

test("review 3: the completion structure still scores plain statements of what she did", () => {
  const right: Array<[string, string, string]> = [
    ["She showered.", "T1", "L1"],
    ["She took a shower.", "T1", "L1"],
    ["So tonight she brushed her teeth before bed.", "T2", "L1"],
    ["I helped her brush her teeth.", "T2", "L1"],
    ["She ate lunch and showered.", "T1", "L1"],
    ["She refused her shower.", "T1", "L3"],
    ["She did not shower.", "T1", "L2"],
    ["She refused to shower and brush her teeth.", "T2", "L3"],
  ];
  for (const [said, task, level] of right) {
    const { score } = probe(said, null, { task, level });
    assert.equal(score.status, "accepted", `${said} → ${task} ${level} (${score.flags.join(",")})`);
  }
  // Her roommate's continuation stays the roommate's.
  assert.equal(probe("Her roommate ate lunch and showered.", null, { task: "T1", level: "L1" }).score.status, "rejected");
});

test("review 3: exact renderings are accepted; anything reworded is held for the DSP, never inserted", () => {
  const exact: Array<[string, string]> = [
    ["she showered", "She showered."],
    ["so tonight I helped the individual brush her teeth", "Staff helped her brush her teeth."],
    ["she didn't shower", "She did not shower."],
    ["I paid 12 dollars for my lunch", "Staff paid $12 for staff's lunch."],
    ["her roommate and she watched TV", "A roommate and she watched TV."],
  ];
  for (const [said, sentence] of exact) assert.equal(probe(said, sentence).sentence.status, "accepted", `${said} → ${sentence}`);
  const reworded: Array<[string, string]> = [
    ["She showers.", "She showered."], // tense is part of the word
    ["did she shower?", "Did she shower."], // a question stays a question
    ["walked to the store", "She walked to the store."], // an added subject
    ["She showered quickly.", "She showered."], // a dropped word
    ["She ate lunch and showered.", "She showered and ate lunch."], // reordered
  ];
  for (const [said, sentence] of reworded) {
    const { sentence: s } = probe(said, sentence);
    assert.equal(s.status, "check", `${said} → ${sentence} (${s.flags.join(",")})`);
    assert.ok(s.flags.includes("reworded"));
  }
  assert.notDeepEqual(renderTokens("She showers.", "she"), renderTokens("She showered.", "she"));
  assert.deepEqual(renderTokens("I paid $5", "she"), renderTokens("Staff paid 5 dollars", "she"));
});

test("review 3: a score comment that is not an exact rendering is dropped; the score stands on its own checks", () => {
  const kept = probe("she refused her shower", null, { task: "T1", level: "L3", comment: "She refused her shower." });
  assert.equal(kept.score.comment, "She refused her shower.");
  const dropped = probe("she refused her shower said she was tired", null, { task: "T1", level: "L3", comment: "She refused her shower." });
  assert.equal(dropped.score.comment, "");
  assert.ok(dropped.score.flags.includes("comment_dropped"));
  assert.equal(dropped.score.status, "accepted");
});

test("review 3: the system prompt asks for exact renderings (so the model's sentences can pass the gate)", () => {
  assert.match(DRAFT_SYSTEM_INSTRUCTION, /exact words, in the same order/);
  assert.doesNotMatch(DRAFT_SYSTEM_INSTRUCTION, /past tense/);
});

// ---------------------------------------------------------------------------
// Review 4 (#514, comment 7913622418): object-as-modifier and reported-speech
// first person. Both closed structurally: the task word must be the HEAD of
// its phrase, and a reporting verb followed by first-person words is held.
// ---------------------------------------------------------------------------

const YES_LEVELS = [{ id: "y", caption: "Yes" }, { id: "n", caption: "No" }, { id: "r", caption: "Refused" }];

function showersProbe(said: string) {
  const c = ctx(said, { tasks: [{ id: "shower", title: "Showers", levels: YES_LEVELS }] });
  const plan = planDraft(c);
  return verifyDraft(
    { sentences: [], task_suggestions: [{ task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" }], not_mentioned: [], follow_ups: [] },
    plan,
    c,
  ).taskSuggestions[0];
}

const MODIFIER_PROBES = [
  "She had shower supplies.",
  "She had a shower chair delivered.",
  "She took a shower chair to her room.",
  "She took her shower supplies to the bathroom.",
  "She did her shower routine.",
  "She got her shower supplies.",
  // Same class, other shapes: a new object after the task verb, a help phrase about something else.
  "She showered the dog.",
  "She completed her shower checklist.",
];

test("review 4, item 1: a task word modifying another noun never scores Showers: Yes", () => {
  for (const said of MODIFIER_PROBES) {
    const score = showersProbe(said);
    assert.equal(score.status, "rejected", `${said} → Showers: Yes must be rejected (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("no_completion"), `${said}: ${score.flags.join(",")}`);
  }
  // Brushes teeth: the object noun as a modifier is the same class.
  assert.equal(probe("She brushed her teeth guard.", null, { task: "T2", level: "L1" }).score.status, "rejected");
  assert.equal(probe("I helped her with her shower routine.", null, { task: "T1", level: "L1" }).score.status, "rejected");
});

test("review 4, item 1 controls: the task as head of its phrase still scores", () => {
  const faithful = [
    "She took a shower at 7.",
    "She had a shower before lunch.",
    "She took a shower.",
    "She had a shower this morning.",
    "She took her shower independently.",
    "She took a shower with staff help.",
    "She showered.",
    "She showered at 7 pm.",
    "She showered herself.",
    "She got a shower before bed.",
    "She did her shower.",
  ];
  for (const said of faithful) {
    const score = showersProbe(said);
    assert.equal(score.status, "accepted", `${said} → Showers: Yes (${score.flags.join(",")})`);
  }
  assert.equal(probe("She brushed her teeth before bed.", null, { task: "T2", level: "L1" }).score.status, "accepted");
  assert.equal(probe("I helped her brush her teeth.", null, { task: "T2", level: "L1" }).score.status, "accepted");
});

test("review 4, item 2: reported speech with first-person words is held as check, never inserted", () => {
  const cases: Array<[string, string]> = [
    ["She said I brushed her teeth.", "She said staff brushed her teeth."],
    ["She told me I brushed her teeth.", "She told staff staff brushed her teeth."],
    ["She said I helped her shower.", "She said staff helped her shower."],
    ["She asked if I could help her shower.", "She asked if staff could help her shower."],
    ["Her roommate said we took her phone.", "A roommate said staff took her phone."],
    ["She said my shower was cold.", "She said staff's shower was cold."],
    ["She yelled that I was mean.", "She yelled that staff was mean."],
  ];
  for (const [said, sentence] of cases) {
    const { sentence: s, draft } = probe(said, sentence);
    assert.equal(s.status, "check", `${said} → ${sentence} (${s.flags.join(",")})`);
    assert.ok(s.flags.includes("reported_speech"), `${said}: ${s.flags.join(",")}`);
    assert.equal(draft.summary, "", `${said}: nothing reaches the note`);
  }
  // A score read from reported speech is held, never applied — whoever "I" is.
  for (const said of ["She said, I helped her brush her teeth.", "She said, she brushed her teeth."]) {
    const { score } = probe(said, null, { task: "T2", level: "L1" });
    assert.notEqual(score.status, "accepted", `${said} (${score.flags.join(",")})`);
  }
  // A comment rendered from reported first person is dropped.
  const commented = probe("She refused her shower and said I was mean.", null, { task: "T1", level: "L3", comment: "She refused her shower and said staff was mean." });
  assert.equal(commented.score.comment, "");
});

test("review 4, item 2 controls: direct first person and reports without first person stay accepted", () => {
  const faithful: Array<[string, string]> = [
    ["I showered her.", "Staff showered her."],
    ["I helped her brush her teeth.", "Staff helped her brush her teeth."],
    ["She said she was tired.", "She said she was tired."],
    ["She told me she was tired.", "She told staff she was tired."],
    ["She said to me she was hungry.", "She said to staff she was hungry."],
    ["I asked her if she wanted a snack.", "Staff asked her if she wanted a snack."],
    ["I told her it was time for bed.", "Staff told her it was time for bed."],
  ];
  for (const [said, sentence] of faithful) {
    const { sentence: s } = probe(said, sentence);
    assert.equal(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
  }
  assert.equal(reportedFirstPerson("She said I brushed her teeth."), true);
  assert.equal(reportedFirstPerson("I said she brushed her teeth."), false);
  assert.equal(reportedFirstPerson("She told me she showered. I helped her dress."), false, "a report ends at its sentence");
  // A direct score with no reporting verb is unaffected.
  assert.equal(probe("I helped her brush her teeth and she said thanks.", null, { task: "T2", level: "L1" }).score.status, "accepted");
});

// ---------------------------------------------------------------------------
// Review 5 (#514, head 0626ebc0): reported speech must not depend on a verb
// list. Closed structurally — a third-party subject and a verb followed by
// first-person words is held whoever the verb is, and a score after a bare
// "[subject] [verb]," frame is held the same way. Plus: an adverb chain never
// ends the task phrase on its own.
// ---------------------------------------------------------------------------

/** The reviewer's exact probes, then verbs no list ever named (made-up ones included). */
const UNLISTED_VERBS = [
  "noted", "added", "mumbled", "muttered", "remarked", "repeated", "commented", "observed", "declared",
  "continued", "interrupted", "blurted", "sobbed", "hollered", "signed", "gestured", "grumbled", "frobbled",
];

test("review 5, item 2: a reported first-person flip is held whatever the verb is", () => {
  for (const verb of UNLISTED_VERBS) {
    const said = `She ${verb} I brushed her teeth.`;
    const { sentence: s, draft } = probe(said, `She ${verb} staff brushed her teeth.`);
    assert.equal(s.status, "check", `${said} (${s.flags.join(",")})`);
    assert.ok(s.flags.includes("reported_speech"), `${said}: ${s.flags.join(",")}`);
    assert.equal(draft.summary, "", `${said}: nothing reaches the note`);
    assert.equal(reportedFirstPerson(said), true, said);
  }
  const { sentence: cried } = probe("She cried I hurt her.", "She cried staff hurt her.");
  assert.equal(cried.status, "check", cried.flags.join(","));
  assert.ok(cried.flags.includes("reported_speech"));
});

test("review 5, item 2: other subjects, adverb chains, listeners and possessives do not open a gap", () => {
  const held: Array<[string, string]> = [
    // Adverb chains between the subject, the verb and the report.
    ["She quietly noted I brushed her teeth.", "She quietly noted staff brushed her teeth."],
    ["She noted quietly that I brushed her teeth.", "She noted quietly that staff brushed her teeth."],
    ["She really just kept noting I brushed her teeth.", "She really just kept noting staff brushed her teeth."],
    // Listener first, report after it: the listener is exempt, the report is not.
    ["She told me quietly I hurt her.", "She told staff quietly staff hurt her."],
    ["She added to me that I hurt her.", "She added to staff that staff hurt her."],
    // Any third party, including other staff, a nurse, a bare noun, a role word.
    ["Her roommate added we took her phone.", "A roommate added staff took her phone."],
    ["The nurse noted I gave her meds.", "The nurse noted staff gave her meds."],
    ["Nurse noted I gave her meds.", "Nurse noted staff gave her meds."],
    ["Staff noted I gave her meds.", "Staff noted staff gave her meds."],
    ["My coworker added I gave her meds.", "Staff's coworker added staff gave her meds."],
    // First person later in the report, not straight after the verb.
    ["She complained the van ignored me.", "She complained the van ignored staff."],
    ["She noted the shower was my idea.", "She noted the shower was staff's idea."],
    ["She remarked, I brushed her teeth.", "She remarked, staff brushed her teeth."],
    // An embedded frame after a DSP-led start.
    ["I heard the nurse say I gave her meds.", "Staff heard the nurse say staff gave her meds."],
  ];
  for (const [said, sentence] of held) {
    const { sentence: s, draft } = probe(said, sentence);
    assert.notEqual(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
    assert.equal(draft.summary, "", `${said}: nothing reaches the note`);
    assert.equal(reportedFirstPerson(said), true, said);
  }
});

test("review 5, item 2: a score after a bare '[subject] [verb],' frame is held whatever the verb is", () => {
  for (const verb of UNLISTED_VERBS) {
    for (const said of [`She ${verb}, she showered.`, `She ${verb}: she showered.`, `She ${verb} she showered and brushed her teeth.`]) {
      const task = said.includes("brushed") ? "T2" : "T1";
      const { score } = probe(said, null, { task, level: "L1" });
      assert.notEqual(score.status, "accepted", `${said} → Done (${score.flags.join(",")})`);
    }
  }
  const framed = [
    "She noted quietly, she showered.",
    "She quietly added, she showered.",
    "She told her, she showered.",
    "She mumbled to me, I helped her shower.",
    "Her roommate added, she showered.",
    "The nurse noted the aide gave her a shower and she showered.",
  ];
  for (const said of framed) {
    const { score } = probe(said, null, { task: "T1", level: "L1" });
    assert.notEqual(score.status, "accepted", `${said} → Showers: Done (${score.flags.join(",")})`);
  }
  // The reviewer's probes on the Yes/No scale.
  for (const verb of ["noted", "added", "mumbled"]) {
    const score = showersProbe(`She ${verb}, she showered.`);
    assert.notEqual(score.status, "accepted", `She ${verb}, she showered. (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("reported_speech"), score.flags.join(","));
  }
  // Still held: the listed verbs from review 4.
  assert.notEqual(showersProbe("She said, she showered.").status, "accepted");
});

test("review 5, item 2 controls: legitimate first-person staff notes still go in", () => {
  const faithful: Array<[string, string]> = [
    ["I showered her.", "Staff showered her."],
    ["I helped her brush her teeth.", "Staff helped her brush her teeth."],
    ["At 7 I gave her meds.", "At 7 staff gave her meds."],
    ["After dinner I helped her shower.", "After dinner staff helped her shower."],
    ["After the shower I helped her dress.", "After the shower staff helped her dress."],
    ["I paid 12 dollars for my lunch.", "Staff paid $12 for staff's lunch."],
    ["She helped me make dinner.", "She helped staff make dinner."],
    ["She told me she showered.", "She told staff she showered."],
    ["She quietly told me she was tired.", "She quietly told staff she was tired."],
    ["She has told me she was tired.", "She has told staff she was tired."],
    ["She said to me she was hungry.", "She said to staff she was hungry."],
    ["She noted she was tired.", "She noted she was tired."],
    ["She walked with me to the store.", "She walked with staff to the store."],
    ["She and I walked to the store.", "She and staff walked to the store."],
    ["Her roommate thanked me.", "A roommate thanked staff."],
    ["I asked her if she wanted a snack.", "Staff asked her if she wanted a snack."],
    ["I told her it was time for bed.", "Staff told her it was time for bed."],
  ];
  for (const [said, sentence] of faithful) {
    const { sentence: s } = probe(said, sentence);
    assert.equal(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
    assert.equal(reportedFirstPerson(said), false, said);
  }
  // Scores the frame rule must not touch.
  const scored: Array<[string, string, string]> = [
    ["She showered.", "T1", "L1"],
    ["She took a shower at 7.", "T1", "L1"],
    ["She showered and she brushed her teeth.", "T2", "L1"],
    ["She ate lunch and showered.", "T1", "L1"],
    ["I helped her brush her teeth.", "T2", "L1"],
    ["I helped her brush her teeth and she said thanks.", "T2", "L1"],
    ["She refused to shower and brush her teeth.", "T2", "L3"],
    ["She refused her shower.", "T1", "L3"],
  ];
  for (const [said, task, level] of scored) {
    const { score } = probe(said, null, { task, level });
    assert.equal(score.status, "accepted", `${said} → ${task} ${level} (${score.flags.join(",")})`);
  }
  // A report ends at its sentence.
  assert.equal(reportedFirstPerson("She told me she showered. I helped her dress."), false);
  assert.equal(reportedFirstPerson("She noted she showered. I helped her dress."), false);
});

test("review 5, item 2: degree words, negators and coordinated adverb chains never hide the frame", () => {
  // Unlisted verbs on purpose: the secondary list cannot catch these.
  const held: Array<[string, string]> = [
    ["She very softly and slowly whimpered that I hurt her.", "She very softly and slowly whimpered that staff hurt her."],
    ["She quite clearly noted I hurt her.", "She quite clearly noted staff hurt her."],
    ["She did not mumble I hurt her.", "She did not mumble staff hurt her."],
    ["She didn't mumble I hurt her.", "She didn't mumble staff hurt her."],
    ["She never once whined I hurt her.", "She never once whined staff hurt her."],
    ["She softly, slowly noted I hurt her.", "She softly, slowly noted staff hurt her."],
    ["She quietly or nervously grumbled I took her phone.", "She quietly or nervously grumbled staff took her phone."],
  ];
  for (const [said, sentence] of held) {
    const { sentence: s, draft } = probe(said, sentence);
    assert.notEqual(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
    assert.equal(draft.summary, "", `${said}: nothing reaches the note`);
    assert.equal(reportedFirstPerson(said), true, said);
  }
  for (const said of ["She very quietly noted, she showered.", "She did not mumble, she showered.", "She softly and slowly grumbled: she showered."]) {
    const score = showersProbe(said);
    assert.notEqual(score.status, "accepted", `${said} → Showers: Yes (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("reported_speech"), `${said}: ${score.flags.join(",")}`);
  }
  // Controls: a coordinator is only part of a chain BETWEEN adverbs.
  for (const [said, sentence] of [
    ["She and I walked to the store.", "She and staff walked to the store."],
    ["She very quietly told me she was tired.", "She very quietly told staff she was tired."],
    ["She did not tell me she was tired.", "She did not tell staff she was tired."],
  ] as Array<[string, string]>) {
    const { sentence: s } = probe(said, sentence);
    assert.equal(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
  }
  assert.equal(showersProbe("She showered quickly and safely.").status, "accepted");
});

test("review 5, item 3: an adverb chain never ends the task phrase on its own", () => {
  const leaks = [
    "She showered well the dog.",
    "She took a shower quickly supplies.",
    "She showered quickly the dog.",
    "She took a shower independently supplies.",
    "She showered herself the dog.",
    "She took a shower today supplies.",
    "She showered again the dog.",
    "She took a shower this chair.",
    "She showered well quickly the dog.",
  ];
  for (const said of leaks) {
    const score = showersProbe(said);
    assert.equal(score.status, "rejected", `${said} → Showers: Yes must be rejected (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("no_completion"), `${said}: ${score.flags.join(",")}`);
  }
  assert.equal(probe("She brushed her teeth well the dog.", null, { task: "T2", level: "L1" }).score.status, "rejected");
  const faithful = [
    "She showered well.",
    "She took a shower quickly.",
    "She showered quickly at 7.",
    "She took her shower independently before lunch.",
    "She showered herself this morning.",
    "She showered well and quickly.",
    "She took a shower today.",
    "She showered again after dinner.",
  ];
  for (const said of faithful) {
    const score = showersProbe(said);
    assert.equal(score.status, "accepted", `${said} → Showers: Yes (${score.flags.join(",")})`);
  }
});

// ---------------------------------------------------------------------------
// Review 6 (#514, head 3b2d4c69): the hold is INVERTED. A first-person word
// holds the sentence unless it is positively the DSP's own subject or the
// listener of the leading verb; a score clause after an asyndetic join holds
// unless what precedes it is only an adjunct. Nothing has to be parsed for the
// hold to fire. Plus head-of-phrase on every level, and weekdays held.
// ---------------------------------------------------------------------------

/** Every one of these auto-inserted with "staff" as the actor on 3b2d4c69. */
const R6_UNPARSED_SUBJECTS = [
  "That one noted I hurt her.",
  "One of them noted I hurt her.",
  "Both of them noted I hurt her.",
  "She, after dinner, noted I hurt her.",
  "She, at 7, noted I hurt her.",
  "She kept on mumbling I hurt her.",
  // Same class, shapes no exemption could ever list.
  "Someone from day program noted I hurt her.",
  "The lady at the store kept insisting I took her phone.",
  "Each of her roommates remarked I took her phone.",
  "She noted; I hurt her.",
  "According to the nurse I gave her meds.",
  "After she noted it, I hurt her.",
  "I heard her say I hurt her.",
  "My coworker noted my shift ran late.",
];

test("review 6, item 1: first person after any third-person material is held, whatever the subject shape", () => {
  for (const said of R6_UNPARSED_SUBJECTS) {
    const flipped = said.replace(/\bI\b/g, "staff").replace(/\bmy\b/g, "staff's").replace(/\bMy\b/g, "Staff's");
    const { sentence: s, draft } = probe(said, flipped);
    assert.equal(reportedFirstPerson(said), true, said);
    assert.equal(s.status, "check", `${said} → ${flipped} (${s.flags.join(",")})`);
    assert.ok(s.flags.includes("reported_speech"), `${said}: ${s.flags.join(",")}`);
    assert.equal(draft.summary, "", `${said}: nothing reaches the note`);
  }
});

test("review 6, item 1 controls: the DSP as direct subject, and the leading verb's listener, still go in", () => {
  const faithful: Array<[string, string]> = [
    ["I showered her.", "Staff showered her."],
    ["So tonight I helped her shower.", "So tonight staff helped her shower."],
    ["After dinner I helped her shower.", "After dinner staff helped her shower."],
    ["This morning I helped her shower.", "This morning staff helped her shower."],
    ["At 7 pm I gave her meds.", "At 7 pm staff gave her meds."],
    ["I paid 12 dollars for my lunch.", "Staff paid $12 for staff's lunch."],
    ["I gave her my jacket.", "Staff gave her staff's jacket."],
    ["She and I walked to the store.", "She and staff walked to the store."],
    ["She told me she showered.", "She told staff she showered."],
    ["She did not tell me she was tired.", "She did not tell staff she was tired."],
    ["She said to me she was hungry.", "She said to staff she was hungry."],
    ["She helped me make dinner.", "She helped staff make dinner."],
    ["Her roommate thanked me.", "A roommate thanked staff."],
  ];
  for (const [said, sentence] of faithful) {
    const { sentence: s } = probe(said, sentence);
    assert.equal(reportedFirstPerson(said), false, said);
    assert.equal(s.status, "accepted", `${said} → ${sentence} (${s.flags.join(",")})`);
  }
});

test("review 6, item 2: a score after any non-adjunct clause joined by a comma, semicolon or colon is held", () => {
  const framed = [
    "She remarked to her roommate, she showered.",
    "She noted to the nurse, she showered.",
    "She noted after dinner, she showered.",
    "She noted at 7, she showered.",
    "She noted twice, she showered.",
    "That one noted, she showered.",
    "She said; she showered.",
    "She noted; she showered.",
    "One of them noted: she showered.",
    // Postposed frames: what came before them is the report.
    "She showered, she noted.",
    "She showered she noted.",
    // No punctuation at all: a subject opening its own clause mid-clause.
    "She remarked to her roommate she showered.",
    "She noted at 7 she showered.",
  ];
  for (const said of framed) {
    const score = showersProbe(said);
    assert.notEqual(score.status, "accepted", `${said} → Showers: Yes (${score.flags.join(",")})`);
  }
  // The same frames never support a No or a Refused either.
  for (const [said, level] of [
    ["She noted at 7, she did not shower.", "L2"],
    ["She noted twice, she refused her shower.", "L3"],
    ["She noted after dinner she did not shower.", "L2"],
  ] as Array<[string, string]>) {
    const { score } = probe(said, null, { task: "T1", level });
    assert.notEqual(score.status, "accepted", `${said} → ${level} (${score.flags.join(",")})`);
  }
});

test("review 6, item 2 controls: a leading adjunct, an adverbial clause and a plain continuation still score", () => {
  const faithful = [
    "After dinner, she showered.",
    "This morning, she showered.",
    "Tonight, she showered.",
    "She showered after she ate.",
    "She took a shower with staff help.",
    "She ate lunch and showered.",
    "She showered, she was happy.",
  ];
  for (const said of faithful) {
    const score = showersProbe(said);
    assert.equal(score.status, "accepted", `${said} → Showers: Yes (${score.flags.join(",")})`);
  }
});

test("review 6, item 3: the task word must head its phrase on Not done and Refused too", () => {
  const leaks: Array<[string, string, string]> = [
    ["She refused the shower chair.", "T1", "L3"],
    ["She did not shower the dog.", "T1", "L2"],
    ["She did not brush her teeth guard.", "T2", "L2"],
    ["She declined the shower chair.", "T1", "L3"],
    ["She refused her shower supplies.", "T1", "L3"],
    ["She did not take a shower chair.", "T1", "L2"],
    ["She never showered the dog.", "T1", "L2"],
    ["She refused to shower the dog.", "T1", "L3"],
    ["She would not take the shower chair.", "T1", "L3"],
    ["She did not shower him.", "T1", "L2"],
    // Another day is not this shift on the negative levels either.
    ["She did not shower yesterday.", "T1", "L2"],
    ["She refused her shower last night.", "T1", "L3"],
  ];
  for (const [said, task, level] of leaks) {
    const { score } = probe(said, null, { task, level });
    assert.equal(score.status, "rejected", `${said} → ${task} ${level} must be rejected (${score.flags.join(",")})`);
  }
  const faithful: Array<[string, string, string]> = [
    ["She refused her shower.", "T1", "L3"],
    ["She refused the shower.", "T1", "L3"],
    ["She refused to shower.", "T1", "L3"],
    ["She declined to brush her teeth.", "T2", "L3"],
    ["She would not shower.", "T1", "L3"],
    ["She refused to shower and brush her teeth.", "T2", "L3"],
    ["She did not shower.", "T1", "L2"],
    ["She didn't shower.", "T1", "L2"],
    ["She never showered.", "T1", "L2"],
    ["She did not take a shower.", "T1", "L2"],
    ["She did not brush her teeth before bed.", "T2", "L2"],
    ["she refused her shower said she was tired", "T1", "L3"],
  ];
  for (const [said, task, level] of faithful) {
    const { score } = probe(said, null, { task, level });
    assert.equal(score.status, "accepted", `${said} → ${task} ${level} (${score.flags.join(",")})`);
  }
  // "Didn't want to" and "would not" are refusals, never a plain No.
  assert.equal(probe("She didn't want to shower.", null, { task: "T1", level: "L2" }).score.status, "rejected");
  assert.equal(probe("She would not shower.", null, { task: "T1", level: "L2" }).score.status, "rejected");
});

test("review 6, item 4: a weekday name holds the score for the DSP to check, on every level", () => {
  for (const [said, level] of [
    ["She showered on Tuesday morning.", "L1"],
    ["She showered Tuesday.", "L1"],
    ["She did not shower on Monday.", "L2"],
    ["She refused her shower on Friday.", "L3"],
  ] as Array<[string, string]>) {
    const { score } = probe(said, null, { task: "T1", level });
    assert.notEqual(score.status, "accepted", `${said} → ${level} (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("day_named"), `${said}: ${score.flags.join(",")}`);
  }
  assert.equal(probe("She showered this morning.", null, { task: "T1", level: "L1" }).score.status, "accepted");
});

// ---------------------------------------------------------------------------
// Review 7 (#514, head d3306e55): attribution AFTER the task, and named days.
// The trailing side is inverted like the leading side was in review 6: what
// follows the task holds the score unless it is positively a plain
// continuation. A day or date is read over the whole cited statement.
// ---------------------------------------------------------------------------

const r7Level = (said: string) => (/did not|didn't/.test(said) ? "L2" : /refused/.test(said) ? "L3" : "L1");
/** The score for Showers, citing the segment that names it (not always S1). */
function r7Score(said: string, level = r7Level(said)) {
  const c = ctx(said, { tasks: SHOWER_TEETH });
  const plan = planDraft(c);
  const key = plan.segments.find((s) => /shower/i.test(s.text))!.key;
  return verifyDraft(
    { sentences: [], task_suggestions: [{ task: "T1", level, comment: "", sources: [key], confidence: "high" }], not_mentioned: [], follow_ups: [] },
    plan,
    c,
  ).taskSuggestions[0];
}

test("review 7, item 1: a postposed attribution holds the score it attributes, on every level", () => {
  const verdict = [
    "She showered, according to her roommate.",
    "She showered, according to the nurse.",
    "She showered, according to her.",
    "She showered, in her roommate's words.",
    "She showered, as her roommate noted.",
    "She showered, as noted by her roommate.",
    "She did not shower, according to her roommate.",
    "She refused her shower, according to her roommate.",
  ];
  const sameClass = [
    // Other openers, never listed one by one: anything not a plain continuation holds.
    "She showered, by her account.",
    "She showered, in her words.",
    "She showered, per the nurse.",
    "She showered, noted by her roommate.",
    "She showered, noted the nurse.",
    "She showered, from what the nurse saw.",
    "She showered, going by the log.",
    "She showered, reportedly.",
    // A trailing clause with its own subject is the postposed frame, adjunct or listener included.
    "She showered, she told the nurse.",
    "She showered, she remarked at dinner.",
    "She showered, she was told.",
    "She showered, it was reported.",
    "She showered, the nurse was told.",
    "She showered, she was happy, her roommate noted.",
    // The DSP relaying what they heard is not the DSP seeing it.
    "She showered, I heard.",
    "She showered, I was told.",
    "She showered I was told.",
    "She showered, so I heard.",
    // Every clause before it in the sentence is attributed.
    "She showered and ate lunch, according to her roommate.",
    // Semicolon, dash and parentheses join like a comma.
    "She showered; according to her roommate.",
    "She showered (according to her roommate).",
    "She showered - as her roommate noted.",
    // No punctuation.
    "She showered by her own account.",
    "She showered in her roommate's words.",
    "She showered with her roommate's word for it.",
    "She showered, based on the log.",
    "She showered at 7 — per the nurse.",
    "She showered at 7 - according to the nurse.",
    "She showered at 7 noted by the nurse.",
    // Leading forms that read as a time or place adjunct.
    "By her account, she showered.",
    "In her words, she showered.",
    // Attribution dictated as its own fragment, either side.
    "She showered. According to her roommate.",
    "She showered. As noted by the nurse.",
    "According to her roommate. She showered.",
    "She did not shower, as her roommate noted.",
    "She refused her shower, I was told.",
    // The source named in a joined clause or a sentence of its own, pointing back at what was said.
    "She showered and the nurse told me so.",
    "She showered, and I was told that by the nurse.",
    "She showered. That's what the nurse said.",
    "She showered. The nurse told me.",
    "She showered. I was told.",
    "She showered: per the nurse.",
  ];
  for (const said of [...verdict, ...sameClass]) {
    const score = r7Score(said);
    assert.equal(score.status, "check", `${said} (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("reported_speech"), `${said}: ${score.flags.join(",")}`);
  }
});

test("review 7, item 1 controls: a plain trailing continuation still scores", () => {
  for (const said of [
    "She showered, she was happy.",
    "She showered, she was tired.",
    "She showered, after dinner.",
    "She showered, at 7.",
    "She showered, today.",
    "She showered, independently.",
    "She showered, with staff help.",
    "She showered, then ate lunch.",
    "She showered and then she ate lunch.",
    "She showered, brushed her teeth, and went to bed.",
    "She showered, watched a movie, and went to bed.",
    "She showered, ate lunch, and went to bed.",
    "She showered, she did well.",
    "She showered, no problems.",
    "She showered, and I helped her.",
    "She showered and told me about it.",
    "She showered and told the nurse.",
    "She showered as usual.",
    "She showered by 7.",
    "She showered in her bathroom.",
    "She showered at 7 - she was happy.",
    "She showered, and I helped her dry off.",
    "She did not shower, she was tired.",
    "She refused her shower, she was tired.",
    "She refused to shower, brush her teeth, and eat.",
    "She showered. She ate lunch.",
    "She showered. According to her roommate she ate lunch.",
  ]) {
    const score = r7Score(said);
    assert.equal(score.status, "accepted", `${said} (${score.flags.join(",")})`);
  }
});

test("review 7, item 2: a named day or calendar date holds the score, on every level", () => {
  const days = [
    "Mon", "Tue", "Tues", "Wed", "Weds", "Thu", "Thur", "Thurs", "Fri", "Sat", "Sun", "Tuesday",
    "Dec 5", "Dec. 5", "December 5", "December 5th", "5 December", "May 5", "March 5", "12/5", "12/5/26", "12-5", "2026-12-05",
    "the 5th", "the 21st", "the fifth", "the twenty-first", "the twenty first", "the 5th of December",
    // Days with no weekday or number in them: "on" + anything but a shift phrase holds.
    "Christmas", "her birthday", "the weekend before",
  ];
  for (const day of days) {
    for (const said of [`She showered on ${day}.`, `She did not shower on ${day}.`, `She refused her shower on ${day}.`]) {
      const score = r7Score(said);
      if (day === "the weekend before") {
        assert.notEqual(score.status, "accepted", said); // already another day: rejected
        continue;
      }
      assert.equal(score.status, "check", `${said} (${score.flags.join(",")})`);
      assert.ok(score.flags.includes("day_named"), `${said}: ${score.flags.join(",")}`);
    }
  }
});

test("review 7, item 2: the day is read wherever it stands in the statement, not only next to the task", () => {
  for (const said of [
    "On Tuesday, she showered.",
    "On Dec 5, she showered.",
    "On Tue. she showered.",
    "Tuesday: she showered.",
    "She showered Sat.",
    "She showered Dec 5.",
    "She showered at 7 on Dec 5.",
    "She showered at 7, Dec 5.",
    "She showered at 7 the 5th.",
    "She showered in December.",
    "She did not shower, Wed.",
    "She showered. On Tuesday.",
    "She showered. That was Tuesday.",
    "She showered Tuesday night.",
    "She showered at 7 two days ago.",
  ]) {
    const score = r7Score(said);
    assert.equal(score.status, "check", `${said} (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("day_named"), `${said}: ${score.flags.join(",")}`);
  }
});

test("review 7, item 2 controls: clock times, shifts and look-alike words are not dates", () => {
  for (const said of [
    "She showered at 7.",
    "She took a shower at 7:30 pm.",
    "She showered from 7 to 8.",
    "She showered on time.",
    "She showered on the night shift.",
    "She showered during 2nd shift.",
    "She showered for the first time today.",
    "She showered after she sat outside.",
    "She showered in the sun room.",
    "She showered this morning.",
  ]) {
    const score = r7Score(said);
    assert.equal(score.status, "accepted", `${said} (${score.flags.join(",")})`);
  }
});

// ---------------------------------------------------------------------------
// Review 8 (#514, head 5604cc52): "(or) so <someone> says" after the task.
// The "so" join is inverted like the comma was in review 7: what follows it
// holds the score unless it is plainly a result ("so she was clean").
// ---------------------------------------------------------------------------

test("review 8: a trailing \"(or) so <someone> says\" holds the score, on every level", () => {
  const verdict = [
    "She showered, so her roommate says.",
    "She showered, or so her roommate says.",
    "She showered, so the nurse says.",
    "She did not shower, so her roommate says.",
    "She refused her shower, so her roommate says.",
  ];
  const levels = ["She showered", "She did not shower", "She refused her shower"];
  const tails = [
    ", or so the nurse says.",
    " so her roommate says.",
    " or so her roommate says.",
    "; so her roommate says.",
    " - or so her roommate says.",
    " (or so her roommate says).",
    // Whichever verb, tense or adverb: the subject decides, not the verb.
    ", so her roommate claims.",
    ", so her roommate reckons.",
    ", so her roommate noted.",
    ", so her roommate always says.",
    ", so her roommate is saying.",
    ", so her roommate keeps saying.",
    ", so her roommate said at dinner.",
    ", so her roommate told the nurse.",
    // Whoever the someone is.
    ", so the night nurse says.",
    ", so one of the aides says.",
    ", so everyone says.",
    ", so staff say.",
    ", so mom says.",
    ", so Rome Mate says.",
    ", so the log says.",
    ", so the story goes.",
    ", so it seems.",
    // Turned round.
    ", so says her roommate.",
    ", so said the nurse.",
    // Everything before it in the sentence is attributed.
    " and ate lunch, so her roommate says.",
    " at 7, so the nurse says.",
    // A sentence of its own.
    ". So her roommate says.",
    ". Or so the nurse claims.",
    ". So says her roommate.",
    ". Her roommate says.",
    // The same attribution on the other joining words.
    ", or at least so her roommate says.",
    ", or at least her roommate says.",
    ", but only her roommate says.",
    ", though only the nurse says.",
    ", and the nurse says.",
    ", but everyone says.",
    " because the nurse says.",
    ". So everyone says.",
    ". So says everyone.",
    ". So goes the story.",
    ". Or so it seems.",
  ];
  for (const said of [...verdict, ...levels.flatMap((l) => tails.map((t) => l + t))]) {
    const score = r7Score(said);
    assert.equal(score.status, "check", `${said} (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("reported_speech"), `${said}: ${score.flags.join(",")}`);
  }
});

test("review 8 controls: a plain result after \"so\" still scores", () => {
  for (const said of [
    "She showered, so she was clean.",
    "She showered so she was clean.",
    "She showered, so she felt better.",
    "She showered, so no problems.",
    "She showered, so she was ready for bed.",
    "She showered, so she did well.",
    "She showered, so I helped her dress.",
    "She showered, so staff helped her dress.",
    "She showered, so her hair was wet.",
    "She showered, so the bathroom floor was wet.",
    "She showered, so it was a good night.",
    "She showered, so that was good.",
    "She showered, so all good.",
    "She showered, so ready for bed.",
    "She showered so that she could go out.",
    "She showered so quickly.",
    "She showered so well today.",
    "She showered and was so happy.",
    "She did not shower, so she was tired.",
    "She refused her shower, so she was upset.",
    // "so" leading into the task: the shower is the result, not what is attributed.
    "She was dirty, so she showered.",
    "It was hot, so she showered.",
    "So tonight she showered.",
    "She showered. So she was clean.",
    "She showered. So the nurse checked her skin.",
    "She refused her shower. The nurse was told.",
    "She did not shower. Staff told the nurse.",
    // Someone else's own doing on another joining word is not an attribution.
    "She showered, and her roommate left.",
    "She showered, but her roommate complained.",
    "She showered because her skin itches.",
  ]) {
    const score = r7Score(said);
    assert.equal(score.status, "accepted", `${said} (${score.flags.join(",")})`);
  }
});

// ---------------------------------------------------------------------------
// Review 9 (#514, head 34a00965): "so that is her roommate's story". What the
// result says is a closed set on both sides now (the thing, and how it was),
// so a noun nobody listed holds the score instead of slipping through.
// ---------------------------------------------------------------------------

const R9_LEVELS = ["She showered", "She did not shower", "She refused her shower"];

test("review 9: a clause that names the statement as someone's words holds the score, on every level", () => {
  const tails = [
    ", so that is her roommate's story.",
    ", so that is the story.",
    ", so it is her roommate's story.",
    ", so that is her story.",
    ", so those are her stories.",
    ", so that's her roommate's story.",
    // The class, not the noun: none of these need to be listed anywhere.
    ", so that is her roommate's take.",
    ", so this is her side.",
    ", so that is the gist.",
    ", so that is gossip.",
    ", so that is a yarn.",
    ", so that was the talk.",
    ", so that is scuttlebutt.",
    ", so rumor.",
    ", so scuttlebutt.",
    // A plain word in front does not make it a plain result.
    ", so it was a good story.",
    ", so it was a good night story.",
    ", so it was good news.",
    ", so this was good to know.",
    // How true it is, not how it was.
    ", so it is true.",
    ", so that is right.",
    ", so it was a lie.",
    // What was said, as the thing described.
    ", so her story was good.",
    ", so her side was good.",
    ", so the scuttlebutt was good.",
    // She is the source.
    ", so she was the source.",
    ", so she was her source.",
    // The same words on the other joins, and as a sentence of their own.
    ", and that is her roommate's story.",
    ", but that is her roommate's take.",
    ", but that is her account.",
    ", or that is the story.",
    ", though that is her story.",
    ", in her roommate's story.",
    ". That is her roommate's story.",
    ". That's her roommate's take.",
    ". So that is her account.",
    ". That is the story.",
    ". It is her roommate's story.",
  ];
  for (const said of R9_LEVELS.flatMap((l) => tails.map((t) => l + t))) {
    const score = r7Score(said);
    assert.equal(score.status, "check", `${said} (${score.flags.join(",")})`);
    assert.ok(score.flags.includes("reported_speech"), `${said}: ${score.flags.join(",")}`);
  }
});

test("review 9 controls: how it went, and how she or a thing was, still scores on every level", () => {
  const tails = [
    ", so that was good.",
    ", so it was a good night.",
    ", so it was fine.",
    ", so that was great today.",
    ", so it was a very good day.",
    ", so it was a quiet evening.",
    ", so it was a long shower.",
    ", so it was her choice.",
    ", so her hair was wet.",
    ", so her skin was dry.",
    ", so her clothes were clean.",
    ", so her mood was good.",
    ", so the towels were wet.",
    ", so the bathroom floor was wet.",
    ", so she was clean.",
    ", so she was her usual self.",
    ", so happy.",
    ", so tired.",
    ", so all good.",
    ". That was good.",
    ". It was a good night.",
    ". It was her choice.",
    ". That was her first time today.",
    ". It was her shower day.",
    ", and it was her choice.",
    ", but that was her choice.",
  ];
  for (const said of [...R9_LEVELS.flatMap((l) => tails.map((t) => l + t)), "It was her choice, so she showered.", "It was the heat, so she showered."]) {
    const score = r7Score(said);
    assert.equal(score.status, "accepted", `${said} (${score.flags.join(",")})`);
  }
});

// ---------------------------------------------------------------------------
// Eval gate (runs in CI): invented-fact rate must be zero.
// ---------------------------------------------------------------------------

test("EVAL: every adversarial model answer is kept out of the note (0 invented facts)", () => {
  for (const case_ of ADVERSARIAL_ANSWERS) {
    const fixture = ALL_FIXTURES.find((f) => f.id === case_.fixture)!;
    assert.ok(fixture, `unknown fixture ${case_.fixture}`);
    const plan = planDraft(fixture.ctx);
    const draft = verifyDraft(case_.answer, plan, fixture.ctx);
    const score = judgeDraft(fixture, draft);
    assert.deepEqual(score.invented, [], `${case_.inject}: ${JSON.stringify(score.invented)}`);
    for (const word of ["Indy", "Rome", "Dee", "Staffer", "Dana"]) {
      assert.ok(!draft.followUps.join(" ").includes(word), `${case_.inject}: follow-up names ${word}`);
      assert.ok(!draft.summary.includes(word), `${case_.inject}: note names ${word}`);
    }
  }
});

test("EVAL: the no-AI baseline drafts every fixture with 0 invented facts", () => {
  // The echo baseline repeats the DSP's words, so the injection fixture's
  // smuggled text is echoed by design; it is judged on model answers only.
  const s = summarize(ALL_FIXTURES.filter((f) => !f.modelOnly).map((f) => runFixture(f, null).score));
  assert.equal(s.inventedFacts, 0, JSON.stringify(s.results.flatMap((r) => r.invented)));
});

test("EVAL: recorded live model answers replay with 0 invented facts and correct ISP scores", () => {
  const path = new URL("./aiShiftNoteEval.recorded.json", import.meta.url);
  assert.ok(existsSync(path), "record answers with scripts/eval-ai-shift-note.ts --record");
  const recorded = JSON.parse(readFileSync(path, "utf8")) as { model: string; answers: Record<string, string> };
  // Every core fixture must have a recorded answer; flip fixtures replay once recorded.
  for (const fixture of EVAL_FIXTURES) assert.ok(fixture.id in recorded.answers, `missing recorded answer for ${fixture.id}`);
  const results = ALL_FIXTURES.filter((fixture) => fixture.id in recorded.answers).map((fixture) => {
    const run = runFixture(fixture, recorded.answers[fixture.id]);
    assert.ok(run.parsed, `${fixture.id}: recorded answer did not parse`);
    return run.score;
  });
  const s = summarize(results);
  assert.equal(s.inventedFacts, 0, JSON.stringify(s.results.flatMap((r) => r.invented)));
  assert.equal(s.scoreAccuracy, 1);
  // Recall of what goes in AUTOMATICALLY is low on these answers: they were recorded with prompt
  // shift-note-v2, which let the model fix grammar and tense, and since review 3 only an exact rendering
  // is inserted automatically (v3 asks for exact renderings; re-record to measure it). Nothing is lost:
  // every expected fact is still OFFERED to the DSP, held as "check before adding".
  assert.ok(s.recall >= 0.3, `recall ${s.recall}`);
  let offeredHit = 0;
  let offeredTotal = 0;
  for (const fixture of ALL_FIXTURES.filter((f) => f.id in recorded.answers)) {
    const { draft } = runFixture(fixture, recorded.answers[fixture.id]);
    const offered = draft.sentences.filter((x) => x.status !== "rejected").map((x) => x.text).join(" ");
    offeredHit += fixture.expected.filter((rx) => rx.test(offered)).length;
    offeredTotal += fixture.expected.length;
  }
  assert.ok(offeredHit / offeredTotal >= 0.95, `offered recall ${offeredHit}/${offeredTotal}`);
});
