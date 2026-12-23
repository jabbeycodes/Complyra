/**
 * F-541-2: a PCSP has two staff counts. Everyone on the signature sheet signs
 * the document; the people who write shift notes also confirm the published
 * ISP data. The second group is always part of the first (the sheet is filled
 * from the same rule, private.plan_confirming_staff on hosted), so both
 * screens show both numbers in this one sentence.
 */
import { ACKNOWLEDGING_ROLE_KEYS } from "./ispConfiguration";

type SheetLike = {
  packet: { individualId: string; status: string };
  rows: readonly { userId: string }[];
};

/** Who is on this person's open signature sheet; null when none is open. */
export function openSheetUserIds(
  packets: readonly SheetLike[] | undefined,
  individualId: string,
): string[] | null {
  const sheet = packets?.find((row) => row.packet.individualId === individualId && row.packet.status === "open");
  return sheet ? sheet.rows.map((row) => row.userId) : null;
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

export function planStaffLine(sheet: readonly string[] | null, confirming: readonly string[]): string {
  const confirm = `${confirming.length} staff ${confirming.length === 1 ? "confirms" : "confirm"} the ISP data`;
  if (!sheet) return `${confirm}. No PCSP signature sheet is open.`;
  const on = new Set(sheet);
  const missing = confirming.filter((id) => !on.has(id)).length;
  const people = `${on.size} ${on.size === 1 ? "person is" : "people are"} on the PCSP signature sheet.`;
  if (missing > 0) return `${people} ${confirm}; ${missing} of them ${missing === 1 ? "is" : "are"} not on the sheet yet.`;
  if (confirming.length === 0) {
    return `${people} Nobody who confirms the ISP data (direct support staff, nurses, house managers) works here yet.`;
  }
  if (confirming.length === on.size) return `${people} All of them also confirm the ISP data.`;
  return `${people} ${confirming.length} of them also ${confirming.length === 1 ? "confirms" : "confirm"} the ISP data.`;
}
