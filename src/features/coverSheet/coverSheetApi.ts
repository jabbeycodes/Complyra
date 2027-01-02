import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CoverSheetDocument, CoverSheetListRow, CoverSheetManagerOption, CoverSheetRevealField, ManagerCoverSheetRow,
} from "./coverSheet";

/**
 * Thin callers for the three role-scoped RPCs. Each party has its own entry
 * point and the database decides what that party may write — these wrappers
 * only shape the calls.
 */
export function hrCoverSheets(client: SupabaseClient, agencyId: string) {
  async function call<T>(action: string, id?: string | null, payload?: object): Promise<T> {
    const { data, error } = await client.rpc("cover_sheet_manage", {
      p_agency: agencyId, p_action: action, p_id: id ?? null, p_payload: payload ?? {},
    });
    if (error) throw new Error(error.message);
    return data as T;
  }
  return {
    list: () => call<CoverSheetListRow[]>("list"),
    managers: () => call<CoverSheetManagerOption[]>("managers"),
    create: (candidateId: string) => call<CoverSheetDocument>("create", null, { candidateId }),
    detail: (id: string) => call<CoverSheetDocument>("detail", id),
    saveSection1: (id: string, values: object) => call<CoverSheetDocument>("save_section1", id, values),
    submitSection1: (id: string, values: object) => call<CoverSheetDocument>("submit_section1", id, values),
    setStartDate: (id: string, startDate: string) => call<CoverSheetDocument>("set_start_date", id, { startDate }),
    reopen: (id: string, section: 1 | 2 | 3, reason: string) =>
      call<CoverSheetDocument>("reopen", id, { section: String(section), reason }),
    issueLink: (id: string, days: number) => call<CoverSheetDocument & { token: string }>("issue_link", id, { days }),
    revokeLink: (id: string) => call<CoverSheetDocument>("revoke_link", id),
    /**
     * T425 / D58: ONE protected value in full, from its own permission-checked
     * RPC (refuses without hr.reveal_cover_sheet_values; every reveal is
     * Activity-logged without the value). The value is returned to the caller
     * only — never cached, never merged into a document.
     */
    reveal: (id: string, field: CoverSheetRevealField) => revealCoverSheetValue(client, agencyId, id, field),
  };
}

/**
 * T425 / D58, T451: the ONE reveal call, shared by every seat that may hold
 * hr.reveal_cover_sheet_values (HR by role default, anyone by per-person
 * grant). Authority is the permission, checked by the RPC itself
 * (private.can_reveal_cover_sheet_values) — never the caller's role or which
 * cover-sheet entry point they opened the sheet from. The value is returned
 * to the caller only: never cached, never merged into a document.
 */
export async function revealCoverSheetValue(
  client: SupabaseClient, agencyId: string, id: string, field: CoverSheetRevealField,
): Promise<string | null> {
  const { data, error } = await client.rpc("cover_sheet_reveal", { p_agency: agencyId, p_id: id, p_field: field });
  if (error) throw new Error(error.message);
  const value = (data as { value?: unknown } | null)?.value;
  return typeof value === "string" ? value : null;
}

export function managerCoverSheets(client: SupabaseClient, agencyId: string) {
  async function call<T>(action: string, id?: string | null, payload?: object): Promise<T> {
    const { data, error } = await client.rpc("cover_sheet_manager", {
      p_action: action, p_id: id ?? null, p_payload: payload ?? {},
    });
    if (error) throw new Error(error.message);
    return data as T;
  }
  return {
    list: () => call<ManagerCoverSheetRow[]>("list"),
    detail: (id: string) => call<CoverSheetDocument>("detail", id),
    saveSection2: (id: string, values: object) => call<CoverSheetDocument>("save_section2", id, values),
    submitSection2: (id: string, values: object) => call<CoverSheetDocument>("submit_section2", id, values),
    /** T451: a granted hiring manager reveals through the same permission-checked RPC as HR. */
    reveal: (id: string, field: CoverSheetRevealField) => revealCoverSheetValue(client, agencyId, id, field),
  };
}

/** Only these Section 1 keys are ever sent; the RPC refuses any other. */
export const SECTION1_KEYS = ["rateOfPay", "workLocation", "scheduleDetails", "employmentType", "startDate", "managerId"] as const;
export const SECTION2_KEYS = ["hiringManagerName", "interviewDate", "metIndividualsAt", "metIndividualsOn"] as const;

export function pickDraft(draft: Record<string, string>, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.filter((k) => k in draft).map((k) => [k, draft[k]]));
}

export function section1Draft(doc: CoverSheetDocument): Record<string, string> {
  const s1 = doc.section1;
  return {
    rateOfPay: s1.rateOfPay === null || s1.rateOfPay === undefined ? "" : String(s1.rateOfPay),
    workLocation: s1.workLocation ?? "",
    scheduleDetails: s1.scheduleDetails ?? "",
    employmentType: s1.employmentType ?? "",
    startDate: s1.startDate ?? "",
    managerId: s1.managerId ?? "",
  };
}

export function section2Draft(doc: CoverSheetDocument, fallbackName: string): Record<string, string> {
  const s2 = doc.section2;
  return {
    hiringManagerName: s2.hiringManagerName ?? fallbackName,
    interviewDate: s2.interviewDate ?? "",
    metIndividualsAt: s2.metIndividualsAt ?? doc.section1.workLocation ?? "",
    metIndividualsOn: s2.metIndividualsOn ?? "",
  };
}
