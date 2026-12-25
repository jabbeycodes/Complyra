/**
 * Live eval for AI shift-note drafting.
 *
 *   npx tsx scripts/eval-ai-shift-note.ts [--model gemini-3.5-flash-lite] [--runs 3] [--record] [--out report.md]
 *
 * Transport (pick one):
 *  - Vertex AI, the production path: set VERTEX_SERVICE_ACCOUNT_JSON,
 *    VERTEX_PROJECT_ID (and optionally VERTEX_LOCATION). Uses the same
 *    vertex.ts transport as the edge functions.
 *  - Any command: set EVAL_TRANSPORT_CMD to a program that reads
 *    {"model": "...", "body": {...generateContent body...}} on stdin and
 *    prints the raw generateContent JSON on stdout.
 *
 * The fixtures are synthetic (no customer data). The request body is built by
 * the same buildDraftRequestBody the edge function uses, and every answer runs
 * through the same verifyDraft, then the independent judge in
 * src/data/aiShiftNoteEval.ts. Exit code 1 when any invented fact lands in a
 * note — the gate is zero.
 *
 * --record rewrites src/data/aiShiftNoteEval.recorded.json with the first
 * run's raw answers, which the unit test replays in CI.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import {
  DEFAULT_DRAFTING_MODEL,
  buildDraftRequestBody,
  costMicroUsd,
  planDraft,
  responseText,
  usageFrom,
} from "../src/data/aiShiftNoteDraft.ts";
import { EVAL_FIXTURES, FLIP_FIXTURES, runFixture, summarize, type FixtureScore } from "../src/data/aiShiftNoteEval.ts";

/** Core fixtures plus the meaning-flip fixtures (PR #514 review). */
const FIXTURES = [...EVAL_FIXTURES, ...FLIP_FIXTURES];
import {
  callVertexGenerate,
  parseServiceAccount,
  resolveModelLocation,
} from "../supabase/functions/extract-pcsp/vertex.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const model = arg("model", DEFAULT_DRAFTING_MODEL);
const runs = Math.max(1, Number(arg("runs", "1")));
const record = process.argv.includes("--record");
const outPath = arg("out", "");

async function generate(body: Record<string, unknown>): Promise<unknown> {
  const saJson = process.env.VERTEX_SERVICE_ACCOUNT_JSON;
  const projectId = process.env.VERTEX_PROJECT_ID;
  if (saJson && projectId) {
    const location = resolveModelLocation(model, process.env.VERTEX_LOCATION || "us");
    const result = await callVertexGenerate({ sa: parseServiceAccount(saJson), projectId, location, model, body });
    if (!result.ok) throw new Error(`Vertex AI HTTP ${result.status} ${result.reason ?? ""}`);
    return result.json;
  }
  const cmd = process.env.EVAL_TRANSPORT_CMD;
  if (!cmd) throw new Error("Set VERTEX_SERVICE_ACCOUNT_JSON + VERTEX_PROJECT_ID, or EVAL_TRANSPORT_CMD.");
  const [bin, ...args] = cmd.split(" ");
  const res = spawnSync(bin, args, { input: JSON.stringify({ model, body }), encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`transport failed: ${res.stderr}`);
  const json = JSON.parse(res.stdout) as Record<string, unknown>;
  if (json._http_error) throw new Error(`transport HTTP ${json._http_error}: ${String(json._body).slice(0, 300)}`);
  return json;
}

async function main() {
  const recorded: Record<string, string> = {};
  const all: FixtureScore[] = [];
  let micro = 0;
  let promptTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  let calls = 0;
  const lines: string[] = [];
  for (let run = 1; run <= runs; run++) {
    for (const fixture of FIXTURES) {
      const body = buildDraftRequestBody(planDraft(fixture.ctx), model);
      const json = await generate(body);
      const usage = usageFrom(json);
      calls += 1;
      micro += costMicroUsd(model, usage);
      promptTokens += usage.promptTokens;
      cachedTokens += usage.cachedTokens;
      outputTokens += usage.outputTokens + usage.thinkingTokens;
      const { text } = responseText(json);
      if (run === 1) recorded[fixture.id] = text;
      const { draft, score, parsed } = runFixture(fixture, text);
      all.push(score);
      lines.push(
        `| ${run} | ${fixture.id} | ${parsed ? "yes" : "NO"} | ${draft.counts.accepted} | ${draft.counts.check} | ${draft.counts.rejected} | ${score.scoresRight}/${score.scoresJudged} | ${score.expectedHit}/${score.expectedTotal} | ${draft.confidence.level} | ${score.invented.length} |`,
      );
      for (const fact of score.invented) lines.push(`|  | ↳ INVENTED (${fact.where}) | ${fact.reason} | ${fact.text.replace(/\|/g, "/")} | | | | | | |`);
    }
  }
  const s = summarize(all);
  const report = [
    `# AI shift-note drafting — live eval`,
    ``,
    `Model **${model}** · ${FIXTURES.length} fixtures × ${runs} run(s) = ${calls} calls · ${new Date().toISOString()}`,
    ``,
    `| Metric | Value |`,
    `|---|---|`,
    `| Claims that landed in notes (sentences + ISP scores) | ${s.claims} |`,
    `| **Invented facts** | **${s.inventedFacts}** (rate ${(s.inventedFactRate * 100).toFixed(2)}%) |`,
    `| ISP score accuracy (judged scores) | ${(s.scoreAccuracy * 100).toFixed(1)}% |`,
    `| Recall of expected facts | ${(s.recall * 100).toFixed(1)}% |`,
    `| Sentences held back for the DSP to check | ${s.heldForCheck} |`,
    `| Claims rejected by the post-check | ${s.rejected} |`,
    `| Tokens (prompt / cached / output) | ${promptTokens} / ${cachedTokens} / ${outputTokens} |`,
    `| Metered cost (2027 list, US endpoint) | $${(micro / 1e6).toFixed(4)} total, $${(micro / 1e6 / calls).toFixed(5)} per draft |`,
    ``,
    `| Run | Fixture | JSON ok | Accepted | Check | Rejected | Scores right | Expected facts | Confidence | Invented |`,
    `|---|---|---|---|---|---|---|---|---|---|`,
    ...lines,
  ].join("\n");
  console.log(report);
  if (outPath) writeFileSync(outPath, report + "\n");
  if (record) {
    writeFileSync(
      new URL("../src/data/aiShiftNoteEval.recorded.json", import.meta.url),
      JSON.stringify({ model, recordedAt: new Date().toISOString(), answers: recorded }, null, 2) + "\n",
    );
    console.error("recorded answers written to src/data/aiShiftNoteEval.recorded.json");
  }
  process.exit(s.inventedFacts === 0 ? 0 : 1);
}

void main().catch((e) => {
  console.error((e as Error).message);
  process.exit(2);
});
