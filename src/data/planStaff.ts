/**
 * F-541-2: a PCSP has two staff counts. Everyone on the signature sheet signs
 * the document; the people who write shift notes also confirm the published
 * ISP data. The second group is always part of the first (the sheet is filled
 * from the same rule, private.plan_confirming_staff on hosted), so both
 * screens show both numbers in this one sentence.
 */
import { ACKNOWLEDGING_ROLE_KEYS } from "./ispConfiguration";
import { countSignatures, planSignatureLine, type PlanSignatureCount } from "./planSignatures";

type SheetRow = { userId: string; signedAt: string | null };

/** What Staff readiness needs to know about the plan's signatures. */
export interface PlanForReadiness {
  count: PlanSignatureCount;
  /** Who is on the open signature sheet; null when none is open. */
  onSheet: readonly string[] | null;
}

export function sheetForReadiness(rows: readonly SheetRow[]): PlanForReadiness {
  return { count: countSignatures(rows), onSheet: rows.map((row) => row.userId) };
}

/** The chart's own count, with the people on the open sheet for that same plan. */
export function planForReadiness(
  workspace:
    | {
        packets: readonly { packet: { individualId: string; documentVersionId: string; status: string }; rows: readonly SheetRow[] }[];
        planStacks: readonly { individualId: string; carePlan: (PlanSignatureCount & { documentVersionId: string | null }) | null }[];
      }
    | null
    | undefined,
  individualId: string,
): PlanForReadiness {
  const plan = workspace?.planStacks.find((row) => row.individualId === individualId)?.carePlan;
  const sheet = workspace?.packets.find(({ packet }) =>
    packet.individualId === individualId && packet.status === "open" && (!plan || packet.documentVersionId === plan.documentVersionId));
  if (sheet) return sheetForReadiness(sheet.rows);
  return { count: plan ?? countSignatures([]), onSheet: null };
}

/** The staff here who confirm the ISP data; null when this viewer has no staff list for the house. */
export function confirmingStaffIds(
  houseStaffIds: readonly string[] | undefined,
  staff: readonly { id: string; roleKey: string }[],
): string[] | null {
  if (!houseStaffIds) return null;
  const here = new Set(houseStaffIds);
  return staff
    .filter((row) => here.has(row.id) && (ACKNOWLEDGING_ROLE_KEYS as readonly string[]).includes(row.roleKey))
    .map((row) => row.id);
}

/** "3 of 8 staff have confirmed it": the ISP data count, worded apart from the PCSP signatures. */
export function ispConfirmedLine(confirmed: number, asked: number): string {
  return `ISP data: ${confirmed} of ${asked} staff ${confirmed === 1 ? "has" : "have"} confirmed it`;
}

export function planStaffLine({ count, onSheet }: PlanForReadiness, confirming: readonly string[]): string {
  const signatures = `PCSP signatures: ${planSignatureLine(count)}.`;
  const confirm = `${confirming.length} staff ${confirming.length === 1 ? "is" : "are"} asked to confirm the ISP data`;
  if (confirming.length === 0) {
    return `${signatures} Nobody who confirms the ISP data (direct support staff, nurses, house managers) works here yet.`;
  }
  if (!onSheet || onSheet.length === 0) return `${signatures} ${confirm}.`;
  const on = new Set(onSheet);
  const missing = confirming.filter((id) => !on.has(id)).length;
  if (missing > 0) return `${signatures} ${confirm}; ${missing} of them ${missing === 1 ? "is" : "are"} not on the PCSP sheet yet.`;
  if (confirming.length === on.size) return `${signatures} The same staff are also asked to confirm the ISP data.`;
  return `${signatures} ${confirming.length} of those ${on.size} ${confirming.length === 1 ? "is" : "are"} also asked to confirm the ISP data.`;
}
