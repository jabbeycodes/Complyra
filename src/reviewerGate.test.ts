import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The reviewer gate decides whether a PR may merge. Its script lives inside
 * the workflow file, so these tests take it from there and run it with GitHub
 * replaced by a fixed list of answers. Waits are recorded, not slept.
 */
const workflow = readFileSync(".github/workflows/reviewer-gate.yml", "utf8");
const block = /python3 - <<'PYEOF'\n([\s\S]*?)\n +PYEOF/.exec(workflow);
assert.ok(block, "the gate script is in the workflow");
const gateScript = block[1].replace(/^ {10}/gm, "");

const fakeGitHub = `
import io, json, os, sys, time, http.client, urllib.error, urllib.request
answers = json.loads(os.environ["FAKE_ANSWERS"])
log = {"calls": [], "waits": []}
def urlopen(req, timeout=None):
    log["calls"].append([req.get_method(), json.loads(req.data) if req.data else None])
    answer = answers.pop(0)
    if answer == "unreachable":
        raise urllib.error.URLError(OSError("network is unreachable"))
    if answer == "dropped":
        raise http.client.RemoteDisconnected("closed without response")
    if answer == "timeout":
        raise TimeoutError("timed out")
    if isinstance(answer, int):
        raise urllib.error.HTTPError(req.full_url, answer, "fake", {}, io.BytesIO(b""))
    return io.BytesIO(json.dumps(answer).encode())
urllib.request.urlopen = urlopen
time.sleep = lambda seconds: log["waits"].append(seconds)
try:
    exec(compile(sys.stdin.read(), "gate", "exec"), {"__name__": "__main__"})
finally:
    with open(os.environ["FAKE_LOG"], "w") as fh:
        json.dump(log, fh)
`;

type Answer = number | "unreachable" | "dropped" | "timeout" | object;
const HEAD = "a".repeat(40);
const pr = { state: "open", html_url: "https://example.test/pr/7", head: { sha: HEAD } };
const verdict = (body: string) => [{ body, user: { login: "jabbeycodes" }, html_url: "https://example.test/c/1" }];
const approved = verdict(`## Review: APPROVED\n\nReviewed head \`${HEAD}\``);
const posted = {};

function runGate(answers: Answer[]) {
  const dir = mkdtempSync(join(tmpdir(), "gate-"));
  try {
    writeFileSync(join(dir, "event.json"), JSON.stringify({ pull_request: { number: 7 } }));
    const run = spawnSync("python3", ["-c", fakeGitHub], {
      input: gateScript,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GH_TOKEN: "test",
        GH_REPO: "owner/repo",
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: join(dir, "event.json"),
        FAKE_ANSWERS: JSON.stringify(answers),
        FAKE_LOG: join(dir, "log.json"),
      },
    });
    const log = JSON.parse(readFileSync(join(dir, "log.json"), "utf8")) as {
      calls: [string, { state: string; description: string } | null][];
      waits: number[];
    };
    const posts = log.calls.filter(([method]) => method === "POST").map(([, body]) => body);
    return { ok: run.status === 0, stderr: run.stderr, calls: log.calls.length, waits: log.waits, posts };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const fault of [500, 502, 503, 504, "unreachable", "dropped", "timeout"] as const) {
  test(`a single ${fault} while reading the PR does not fail the gate`, () => {
    const run = runGate([fault, pr, approved, posted]);
    assert.ok(run.ok, run.stderr);
    assert.equal(run.posts.at(-1)?.state, "success");
    assert.equal(run.waits.length, 1);
  });
}

test("a 503 while reading comments or posting the status is retried too", () => {
  const run = runGate([pr, 503, approved, 503, posted]);
  assert.ok(run.ok, run.stderr);
  assert.equal(run.posts.length, 2);
  assert.deepEqual(run.posts[0], run.posts[1], "the retry posts the same verdict");
});

test("retries stop: a lasting outage still fails the gate and posts nothing", () => {
  const run = runGate(Array(20).fill(503));
  assert.equal(run.ok, false);
  assert.match(run.stderr, /HTTP Error 503/);
  assert.equal(run.calls, 4);
  assert.equal(run.posts.length, 0);
  // Four 60-second timeouts plus the waits must fit the job's 5 minutes.
  const waited = run.waits.reduce((a, b) => a + b, 0);
  assert.ok(waited > 35 && 4 * 60 + waited < 300, `waited ${waited}s`);
});

for (const code of [400, 401, 403, 404, 422, 429]) {
  test(`a ${code} fails at once, with no retry`, () => {
    const run = runGate([code, pr, approved, posted]);
    assert.equal(run.ok, false);
    assert.equal(run.calls, 1);
    assert.deepEqual(run.waits, []);
  });
}

const outcomes: [string, object[], string][] = [
  ["no verdict", [], "pending"],
  ["approval", approved, "success"],
  ["changes requested", verdict("## Review: CHANGES REQUESTED"), "failure"],
  ["unclear verdict", verdict("## Review\n\nSome notes"), "pending"],
  ["approval of an earlier head", verdict("## Review: APPROVED\n\nReviewed head `bbbbbbbb`"), "pending"],
];
for (const [name, comments, state] of outcomes) {
  test(`${name} posts ${state}, with or without a fault on the way`, () => {
    const calm = runGate([pr, comments, posted]);
    const rough = runGate([503, pr, "dropped", comments, 502, posted]);
    assert.equal(calm.posts[0]?.state, state);
    assert.ok(rough.ok, rough.stderr);
    for (const post of rough.posts) assert.deepEqual(post, calm.posts[0]);
  });
}
