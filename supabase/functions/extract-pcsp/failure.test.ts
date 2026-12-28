/**
 * extract-pcsp failure classification: the real cause of a failed model
 * call (credential / permission / model / endpoint / request / quota /
 * upstream / empty / parse) must reach the queue record and the log — and
 * nothing but class, status and a sanitized reason code may.
 *
 * Run: node --import tsx --test supabase/functions/extract-pcsp/failure.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyHttpStatus,
  failureCode,
  failureDescription,
  failureEmpty,
  failureFromException,
  failureFromHttp,
  failureLogLine,
  failureParse,
  isRetryable,
} from "./failure.ts";
import {
  callVertexGenerate,
  clearCachedToken,
  mintAccessToken,
  safeReasonCode,
  VertexAuthError,
  VertexGenerateError,
  type ServiceAccount,
} from "./vertex.ts";

const PEM_BEGIN = ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ");
const PEM_END = ["-----END", "PRIVATE", "KEY-----"].join(" ");

async function testServiceAccount(): Promise<ServiceAccount> {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const b64 = Buffer.from(await crypto.subtle.exportKey("pkcs8", kp.privateKey)).toString("base64");
  return {
    clientEmail: "extract-pcsp@test-project.iam.gserviceaccount.com",
    privateKeyPem: `${PEM_BEGIN}\n${(b64.match(/.{1,64}/g) ?? [b64]).join("\n")}\n${PEM_END}\n`,
    tokenUri: "https://oauth2.googleapis.com/token",
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("HTTP statuses map to distinct error classes", () => {
  assert.equal(classifyHttpStatus(401), "credential");
  assert.equal(classifyHttpStatus(403), "permission");
  assert.equal(classifyHttpStatus(404), "model");
  assert.equal(classifyHttpStatus(400), "request");
  assert.equal(classifyHttpStatus(429), "quota");
  assert.equal(classifyHttpStatus(503), "upstream");
});

test("transport exceptions classify as credential vs endpoint", () => {
  const cred = failureFromException(new VertexAuthError("Token request failed with HTTP 400 (invalid_grant).", 400, "invalid_grant"));
  assert.deepEqual(cred, { error_class: "credential", http_status: 400, reason: "invalid_grant" });
  const badKey = failureFromException(new VertexAuthError("Could not sign the service-account JWT: bad"));
  assert.deepEqual(badKey, { error_class: "credential", http_status: null, reason: "token_mint_failed" });
  const net = failureFromException(new VertexGenerateError(502, "Vertex AI request failed: getaddrinfo ENOTFOUND"));
  assert.deepEqual(net, { error_class: "endpoint", http_status: null, reason: "network_error" });
});

test("only permanent failures skip the retry", () => {
  assert.equal(isRetryable(failureFromHttp(404, "NOT_FOUND")), false);
  assert.equal(isRetryable(failureFromHttp(403)), false);
  assert.equal(isRetryable(failureFromHttp(400)), false);
  assert.equal(isRetryable(failureFromException(new VertexAuthError("x", 400, "invalid_grant"))), false);
  assert.equal(isRetryable(failureFromHttp(429)), true);
  assert.equal(isRetryable(failureFromHttp(500)), true);
  assert.equal(isRetryable(failureParse("invalid_json")), true);
  assert.equal(isRetryable(failureEmpty("MAX_TOKENS")), true);
});

test("the reviewer description names the real failure, not a generic parse message", () => {
  const f = failureFromHttp(404, "NOT_FOUND");
  const d = failureDescription(f, "gemini-2.5-flash", "us");
  assert.match(d, /model was not found at its Google Cloud location/);
  assert.match(d, /Error: model · HTTP 404 NOT_FOUND \(model gemini-2\.5-flash at us\)/);
  assert.doesNotMatch(d, /could not parse/);
  assert.match(d, /A reviewer must read the document/);
  // Only a genuine parse failure says "parse".
  assert.match(failureDescription(failureParse("schema_mismatch"), "m", "us"), /could not parse/);
  assert.equal(failureCode(failureFromException(new VertexGenerateError(502, "x"))), "endpoint · network_error");
});

test("reason codes are sanitized: free text never passes", () => {
  assert.equal(safeReasonCode("NOT_FOUND"), "NOT_FOUND");
  assert.equal(safeReasonCode("invalid_grant"), "invalid_grant");
  assert.equal(safeReasonCode("Patient John has diabetes"), undefined);
  assert.equal(safeReasonCode("a".repeat(80)), undefined);
  assert.equal(safeReasonCode(42), undefined);
  assert.equal(failureFromHttp(400, "Invalid value at 'contents[0]' (Hypertension)").reason, null);
});

test("log line carries ids, class and status only", () => {
  const line = failureLogLine({
    uploadId: "u-1",
    model: "gemini-2.5-flash",
    location: "us",
    attempt: 1,
    failure: failureFromHttp(404, "NOT_FOUND"),
  });
  assert.deepEqual(JSON.parse(line), {
    event: "extract_pcsp_model_failure",
    upload_id: "u-1",
    model: "gemini-2.5-flash",
    location: "us",
    attempt: 1,
    error_class: "model",
    http_status: 404,
    reason: "NOT_FOUND",
  });
});

test("callVertexGenerate returns Google's canonical status, never the message", async () => {
  clearCachedToken();
  const sa = await testServiceAccount();
  const fetchStub = (async (url: string | URL) => {
    if (String(url).includes("oauth2")) return jsonResponse(200, { access_token: "t", expires_in: 3600 });
    return jsonResponse(404, {
      error: {
        code: 404,
        status: "NOT_FOUND",
        message: "Publisher Model `projects/p/locations/us/publishers/google/models/gemini-2.5-flash` was not found",
      },
    });
  }) as typeof fetch;
  const r = await callVertexGenerate({ sa, projectId: "p", location: "us", model: "gemini-2.5-flash", body: {}, fetchImpl: fetchStub });
  assert.deepEqual(r, { ok: false, status: 404, reason: "NOT_FOUND" });
  clearCachedToken();
});

test("a token-endpoint rejection carries status + OAuth code, never error_description", async () => {
  const sa = await testServiceAccount();
  const fetchStub = (async () =>
    jsonResponse(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." })) as typeof fetch;
  await assert.rejects(mintAccessToken(sa, fetchStub), (e: unknown) => {
    assert.ok(e instanceof VertexAuthError);
    assert.equal(e.status, 400);
    assert.equal(e.reason, "invalid_grant");
    assert.doesNotMatch(e.message, /Invalid JWT Signature/);
    assert.deepEqual(failureFromException(e), { error_class: "credential", http_status: 400, reason: "invalid_grant" });
    return true;
  });
});
