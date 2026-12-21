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
  assert.deepEqual(faithful.map((o) => o.status), faithful.map(() => "accepted"), JSON.stringify(faithful));
});

test("item 1: 'with no help' means independent — it is neither a negation nor 'with help'", () => {
  const c = ctx("made her bed with no help\nshe brushed her teeth with help");
  const out = sentenceStatuses(c, [
    ["She made her bed independently.", ["S1"]],
    ["She made her bed with help.", ["S1"]],
    ["She brushed her teeth independently.", ["S2"]],
  ]);
  assert.deepEqual(out.map((o) => o.status), ["accepted", "check", "check"]);
});

test("item 2: words from two different things said are never pooled into one claim", () => {
  const c = ctx(FLIP_WORDS);
  const out = sentenceStatuses(c, [
    ["She refused lunch.", ["S5", "S6"]],
    ["She refused her towels.", ["S5"]],
    ["She ate her dinner.", ["S5", "S6"]],
  ]);
  for (const o of out) assert.notEqual(o.status, "accepted", `${o.text}: ${o.flags.join(",")}`);
  // A sentence that joins two things said, each carried whole by its own clause, still passes.
  const joined = sentenceStatuses(c, [["She ate lunch at noon and set the table after dinner.", ["S6"]]]);
  assert.equal(joined[0].status, "accepted");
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
  const c = ctx("brushed her teeth after 2 verbal prompts", {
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

test("review 2, item 1: faithful restatements of the same words still pass", () => {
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
  assert.deepEqual(out.map((o) => o.status), out.map(() => "accepted"), JSON.stringify(out));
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
    run([suggest("T4", "L2", "S9")])[0], // needed a verbal prompt to brush her teeth
    run([suggest("T2", "L1", "S10")])[0], // showered independently
  ];
  assert.deepEqual(right.map((r) => r.status), ["accepted", "accepted", "accepted", "accepted"], JSON.stringify(right));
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
  assert.ok(s.recall >= 0.8, `recall ${s.recall}`);
});
