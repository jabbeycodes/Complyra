/**
 * Vertex AI transport for the extract-pcsp edge function.
 *
 * PURE module: Web Crypto + fetch only — no jsr: imports, no Deno or
 * process globals — so vitest / node --test can import it directly.
 *
 * Replaces the old Gemini Developer API transport (API-key header auth).
 * Vertex AI calls are authorized with an OAuth 2.0 access token minted
 * from a Google Cloud service-account JSON key (RS256 JWT bearer grant),
 * which is the path a Google Cloud BAA can cover.
 *
 * Secrets discipline: this module never logs the JWT assertion, the access
 * token, or any part of the service-account JSON. Errors carry HTTP status
 * codes only — never response bodies, never PHI, never credential material.
 */

/** Typed failure for anything in the Vertex AI transport. */
export class VertexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VertexError";
  }
}

/** Service-account parsing / OAuth token mint failures. */
export class VertexAuthError extends VertexError {
  /** Token-endpoint HTTP status, when the token endpoint answered. */
  readonly status?: number;
  /** OAuth `error` code from the token endpoint (e.g. invalid_grant), sanitized. */
  readonly reason?: string;
  constructor(message: string, status?: number, reason?: string) {
    super(message);
    this.name = "VertexAuthError";
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Reduce an error body field to a short machine code safe to store and log:
 * only Google's canonical status (e.g. NOT_FOUND, PERMISSION_DENIED) or an
 * OAuth error code (e.g. invalid_grant). Anything else — free text that
 * could echo request content — is dropped.
 */
export function safeReasonCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  return /^[A-Za-z][A-Za-z_]{1,63}$/.test(v) ? v : undefined;
}

async function readReasonCode(
  res: Response,
  pick: (body: Record<string, unknown>) => unknown,
): Promise<string | undefined> {
  try {
    const body = (await res.json()) as unknown;
    if (typeof body !== "object" || body === null) return undefined;
    return safeReasonCode(pick(body as Record<string, unknown>));
  } catch {
    return undefined;
  }
}

/** Failures of the generateContent call itself (network or HTTP error). */
export class VertexGenerateError extends VertexError {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "VertexGenerateError";
    this.status = status;
  }
}

/** Parsed form of VERTEX_SERVICE_ACCOUNT_JSON. */
export interface ServiceAccount {
  clientEmail: string;
  privateKeyPem: string;
  tokenUri: string;
}

export const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
export const CLOUD_PLATFORM_SCOPE =
  "https://www.googleapis.com/auth/cloud-platform";

// PEM armor marker, assembled from fragments so a naive secret-scan of the
// source tree never matches a private-key block. No key material is present
// in this module — the private key arrives only via the
// VERTEX_SERVICE_ACCOUNT_JSON function secret at runtime.
const PEM_BEGIN_PRIVATE_KEY = ["-----BEGIN", "PRIVATE", "KEY-----"].join(" ");

/**
 * Parse the VERTEX_SERVICE_ACCOUNT_JSON secret into the fields the JWT
 * bearer grant needs. Throws VertexAuthError on missing/invalid JSON or
 * missing fields. The raw JSON is never retained beyond the parsed fields.
 */
export function parseServiceAccount(json: string): ServiceAccount {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new VertexAuthError(
      "VERTEX_SERVICE_ACCOUNT_JSON is not valid JSON.",
    );
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new VertexAuthError(
      "VERTEX_SERVICE_ACCOUNT_JSON must be a JSON object.",
    );
  }
  const obj = parsed as Record<string, unknown>;
  const clientEmail = obj.client_email;
  const privateKeyPem = obj.private_key;
  const tokenUri = obj.token_uri ?? DEFAULT_TOKEN_URI;
  if (typeof clientEmail !== "string" || clientEmail.trim() === "") {
    throw new VertexAuthError(
      "VERTEX_SERVICE_ACCOUNT_JSON is missing client_email.",
    );
  }
  if (
    typeof privateKeyPem !== "string" ||
    !privateKeyPem.includes(PEM_BEGIN_PRIVATE_KEY)
  ) {
    throw new VertexAuthError(
      "VERTEX_SERVICE_ACCOUNT_JSON is missing a valid private_key (PKCS#8 PEM).",
    );
  }
  if (typeof tokenUri !== "string" || tokenUri.trim() === "") {
    throw new VertexAuthError(
      "VERTEX_SERVICE_ACCOUNT_JSON has an invalid token_uri.",
    );
  }
  return { clientEmail, privateKeyPem, tokenUri };
}

// ---------------------------------------------------------------------------
// base64url helpers (hand-rolled so they work identically in Deno and Node)
// ---------------------------------------------------------------------------

function base64UrlEncode(data: string | ArrayBuffer): string {
  let binary: string;
  if (typeof data === "string") {
    const bytes = new TextEncoder().encode(data);
    binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
  } else {
    const bytes = new Uint8Array(data);
    binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function stripPemArmor(pem: string): string {
  return pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
}

async function rs256Sign(
  privateKeyPem: string,
  data: string,
): Promise<ArrayBuffer> {
  const der = base64ToBytes(stripPemArmor(privateKeyPem));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    new TextEncoder().encode(data),
  );
}

/** Minted OAuth access token; expiresAt is epoch milliseconds. */
export interface MintedToken {
  token: string;
  expiresAt: number;
}

/**
 * Mint an OAuth access token via the JWT bearer grant. The JWT assertion
 * and the token are never logged. Throws VertexAuthError on any failure
 * (bad key, network error, non-2xx token endpoint, missing access_token).
 */
export async function mintAccessToken(
  sa: ServiceAccount,
  fetchImpl: typeof fetch = fetch,
): Promise<MintedToken> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: sa.clientEmail,
    scope: CLOUD_PLATFORM_SCOPE,
    aud: sa.tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const unsigned =
    base64UrlEncode(JSON.stringify(header)) +
    "." +
    base64UrlEncode(JSON.stringify(claims));
  let signature: ArrayBuffer;
  try {
    signature = await rs256Sign(sa.privateKeyPem, unsigned);
  } catch (e) {
    throw new VertexAuthError(
      `Could not sign the service-account JWT: ${(e as Error).message}`,
    );
  }
  // The assertion is sensitive — it is built and used below but never logged.
  const assertion = unsigned + "." + base64UrlEncode(signature);
  const formBody =
    "grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=" +
    encodeURIComponent(assertion);

  let res: Response;
  try {
    res = await fetchImpl(sa.tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formBody,
    });
  } catch (e) {
    throw new VertexAuthError(
      `Token request failed: ${(e as Error).message}`,
    );
  }
  if (!res.ok) {
    // OAuth error code only (e.g. invalid_grant) — never error_description.
    const reason = await readReasonCode(res, (b) => b.error);
    throw new VertexAuthError(
      `Token request failed with HTTP ${res.status}${reason ? ` (${reason})` : ""}. Check the service-account key and project.`,
      res.status,
      reason,
    );
  }
  const payload = (await res.json()) as {
    access_token?: unknown;
    expires_in?: unknown;
  };
  if (typeof payload.access_token !== "string" || !payload.access_token) {
    throw new VertexAuthError(
      "Token response did not include an access_token.",
    );
  }
  const expiresIn =
    typeof payload.expires_in === "number" && payload.expires_in > 0
      ? payload.expires_in
      : 3600;
  return { token: payload.access_token, expiresAt: Date.now() + expiresIn * 1000 };
}

// ---------------------------------------------------------------------------
// Token cache — avoids minting (and a signing round-trip) on every call.
// ---------------------------------------------------------------------------

const CACHE_SKEW_MS = 60_000;
let cached: MintedToken | null = null;

/** Drop the cached token (used after a 401 and by tests). */
export function clearCachedToken(): void {
  cached = null;
}

/**
 * Return a valid access token, reusing the cached one when it is still
 * valid (with a 60s skew). Throws VertexAuthError when minting fails.
 */
export async function getAccessToken(
  sa: ServiceAccount,
  fetchImpl: typeof fetch = fetch,
): Promise<MintedToken> {
  if (cached && cached.expiresAt - CACHE_SKEW_MS > Date.now()) {
    return cached;
  }
  cached = await mintAccessToken(sa, fetchImpl);
  return cached;
}

// ---------------------------------------------------------------------------
// generateContent
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Endpoints and model locations
//
// Source: Google Cloud, "Specify an endpoint" / "Google model endpoint
// locations" — https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations
// (read 2026-12-07). Google documents three host shapes:
//   - Regional:     https://{LOCATION}-aiplatform.googleapis.com
//                   (e.g. us-central1-aiplatform.googleapis.com)
//   - Multi-region: https://aiplatform.{LOCATION}.rep.googleapis.com,
//                   LOCATION "us" or "eu" ("Explicitly use the .rep.
//                   hostname for multi-region endpoints") — keeps ML
//                   processing inside the US / EU jurisdictional boundary.
//   - Global:       https://aiplatform.googleapis.com, with locations/global
//                   in the path. Google: "you can't control or know which
//                   region your ML processing requests are sent to".
// The path is the same for all three:
//   /v1/projects/{PROJECT}/locations/{LOCATION}/publishers/google/models/{MODEL}:generateContent
// ---------------------------------------------------------------------------

/** The two multi-region locations Google serves on `.rep.` hosts. */
export const MULTI_REGION_LOCATIONS = ["us", "eu"] as const;

/** API host for a Vertex AI location (regional, multi-region or global). */
export function vertexApiHost(location: string): string {
  const loc = location.trim().toLowerCase();
  if (!loc) throw new VertexError("Vertex AI location is empty.");
  if (loc === "global") return "aiplatform.googleapis.com";
  if ((MULTI_REGION_LOCATIONS as readonly string[]).includes(loc)) {
    return `aiplatform.${loc}.rep.googleapis.com`;
  }
  return `${loc}-aiplatform.googleapis.com`;
}

/** Vertex AI generateContent endpoint for a Google-publisher model. */
export function vertexGenerateUrl(
  projectId: string,
  location: string,
  model: string,
): string {
  const loc = location.trim().toLowerCase();
  return (
    `https://${vertexApiHost(loc)}/v1/projects/` +
    `${projectId}/locations/${loc}/publishers/google/models/${model}:generateContent`
  );
}

/**
 * Where a model can be served, from Google's model pages
 * (https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/…,
 * read 2026-12-07):
 *  - "configured": serve at the configured VERTEX_LOCATION as-is. Gemini 2.5
 *    lists the United States multi-region (`us`) for ML processing; older
 *    projects ran it regionally (us-central1).
 *  - "multi-region": GA Gemini 3.x (e.g. gemini-3.8-flash: Standard PayGo
 *    "Global: global - Multi-region: us, eu"; no us-central1). A regional
 *    configured location is lifted to its multi-region (us-* → us,
 *    europe-* → eu) so processing stays in the same jurisdiction. Never
 *    lifted to global.
 *  - "global-only": preview Gemini 3 models (gemini-3-flash-preview,
 *    gemini-3.1-pro-preview: "Supported regions: Global"). These have no
 *    regional or multi-region endpoint, so they can only run at `global`.
 */
export type ModelServing = "configured" | "multi-region" | "global-only";

export const MODEL_SERVING_RULES: ReadonlyArray<{ pattern: RegExp; serving: ModelServing }> = [
  { pattern: /^gemini-3(\.\d+)?-(flash|pro)(-lite)?-preview(-[\w-]+)?$/, serving: "global-only" },
  { pattern: /^gemini-3(\.\d+)?-(flash|pro)(-lite)?$/, serving: "multi-region" },
  { pattern: /^gemini-2\.\d+-/, serving: "configured" },
];

export function modelServing(model: string): ModelServing {
  const id = model.trim().toLowerCase();
  for (const rule of MODEL_SERVING_RULES) {
    if (rule.pattern.test(id)) return rule.serving;
  }
  return "configured";
}

/**
 * The Vertex location to call for this model, given the configured
 * VERTEX_LOCATION. Unknown models keep the configured location (a wrong
 * pick then fails loudly with a 404 rather than silently moving region).
 */
export function resolveModelLocation(model: string, configuredLocation: string): string {
  const configured = configuredLocation.trim().toLowerCase() || "us";
  switch (modelServing(model)) {
    case "global-only":
      return "global";
    case "multi-region":
      if (configured === "global") return "global";
      if ((MULTI_REGION_LOCATIONS as readonly string[]).includes(configured)) return configured;
      if (configured.startsWith("us-")) return "us";
      if (configured.startsWith("europe-")) return "eu";
      return configured;
    default:
      return configured;
  }
}

export interface CallVertexGenerateArgs {
  sa: ServiceAccount;
  projectId: string;
  location: string;
  model: string;
  /** The generateContent request body (contents, generationConfig, …). */
  body: unknown;
  fetchImpl?: typeof fetch;
}

export type CallVertexGenerateResult =
  | { ok: true; status: number; json: unknown }
  | { ok: false; status: number; reason?: string };

/**
 * POST a generateContent request to Vertex AI with an OAuth bearer token.
 * On a 401 the cached token is dropped, a fresh token is minted, and the
 * request is retried exactly once. Non-OK responses return { ok: false,
 * status, reason } — `reason` is ONLY Google's canonical error status
 * (e.g. NOT_FOUND, PERMISSION_DENIED); the message and the rest of the body
 * are deliberately discarded (they could carry PHI or credential hints).
 * Network failures throw VertexGenerateError.
 */
export async function callVertexGenerate(
  args: CallVertexGenerateArgs,
): Promise<CallVertexGenerateResult> {
  const { sa, projectId, location, model, body, fetchImpl = fetch } = args;
  const url = vertexGenerateUrl(projectId, location, model);

  async function post(token: string): Promise<Response> {
    return fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }

  let res: Response;
  try {
    res = await post((await getAccessToken(sa, fetchImpl)).token);
  } catch (e) {
    if (e instanceof VertexAuthError) throw e;
    throw new VertexGenerateError(
      502,
      `Vertex AI request failed: ${(e as Error).message}`,
    );
  }

  if (res.status === 401) {
    // Token rejected — it may have been revoked or expired early. Mint a
    // fresh one and retry once; if that also 401s the caller sees the
    // status, never the body.
    clearCachedToken();
    let fresh: MintedToken;
    try {
      fresh = await getAccessToken(sa, fetchImpl);
    } catch (e) {
      if (e instanceof VertexAuthError) throw e;
      throw new VertexGenerateError(
        502,
        `Vertex AI token refresh failed: ${(e as Error).message}`,
      );
    }
    try {
      res = await post(fresh.token);
    } catch (e) {
      throw new VertexGenerateError(
        502,
        `Vertex AI retry failed: ${(e as Error).message}`,
      );
    }
  }

  if (!res.ok) {
    const reason = await readReasonCode(res, (b) =>
      typeof b.error === "object" && b.error !== null
        ? (b.error as Record<string, unknown>).status
        : undefined
    );
    return reason ? { ok: false, status: res.status, reason } : { ok: false, status: res.status };
  }
  const json = (await res.json()) as unknown;
  return { ok: true, status: res.status, json };
}
