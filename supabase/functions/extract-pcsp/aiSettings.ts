/**
 * Pure helpers for the AI settings the extract-pcsp function reads and
 * writes (platform_ai_settings, agency_ai_settings). No credential passes
 * through here: the service account stays a function secret.
 */

export const FALLBACK_MODEL = "gemini-2.5-flash";

/** The agency's model, else the platform default, else GEMINI_MODEL. */
export function chooseModel(
  agencyModel: string | null | undefined,
  platformDefault: string | null | undefined,
  envModel: string | null | undefined,
): string {
  for (const model of [agencyModel, platformDefault, envModel]) {
    if (model && model.trim()) return model.trim();
  }
  return FALLBACK_MODEL;
}

export interface CheckResult {
  ok: boolean;
  model: string;
  projectId: string;
  location: string;
  at: Date;
  error?: string;
}

/** The platform_ai_settings columns a connection check updates. */
export function checkResultRow(result: CheckResult) {
  return {
    last_check_at: result.at.toISOString(),
    last_check_ok: result.ok,
    last_check_model: result.model,
    last_check_error: result.ok ? null : (result.error ?? "The check failed.").slice(0, 500),
    vertex_project_id: result.projectId,
    vertex_location: result.location,
  };
}
