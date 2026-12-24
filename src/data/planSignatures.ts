/**
 * T742: THE answer to "how many staff were asked to sign this plan, and how
 * many have?" A PCSP's signature sheet (the acknowledgment packet) is the
 * record. The chart's plan item keeps its own signature rows as well, and
 * counting those on one screen and the sheet on another gave one plan two
 * counts. Every screen takes its count and its sentence from here.
 */
export interface PlanSignatureCount {
  signedCount: number;
  assignedCount: number;
}

export interface PlanSheetSources {
  packets: readonly { id: string; documentVersionId: string }[];
  rows: readonly { packetId: string; signedAt: string | null }[];
}

export function countSignatures(rows: readonly { signedAt: string | null }[]): PlanSignatureCount {
  return { signedCount: rows.filter((row) => row.signedAt).length, assignedCount: rows.length };
}

/** The count on this document version's sheet; null when it has no sheet. */
export function planSheetCount(documentVersionId: string | null, { packets, rows }: PlanSheetSources): PlanSignatureCount | null {
  const sheets = new Set(packets.filter((row) => row.documentVersionId === documentVersionId).map((row) => row.id));
  return sheets.size ? countSignatures(rows.filter((row) => sheets.has(row.packetId))) : null;
}

/** A PCSP item on the chart counts its sheet; protocols and delegations keep their own signatures. */
export function withSheetCounts<T extends PlanSignatureCount & { item: { kind: string; documentVersionId: string | null } }>(
  view: T,
  sources: PlanSheetSources,
): T {
  const sheet = view.item.kind === "pcsp" ? planSheetCount(view.item.documentVersionId, sources) : null;
  return sheet ? { ...view, ...sheet } : view;
}

/**
 * The one sentence for the count. It counts the people asked to sign, not the
 * staff who work here: nobody is asked until a signature sheet is opened.
 */
export function planSignatureLine({ signedCount, assignedCount }: PlanSignatureCount): string {
  if (assignedCount === 0) return "No staff have been asked to sign it yet";
  return `${signedCount} of ${assignedCount} staff asked to sign ${signedCount === 1 ? "has" : "have"} signed`;
}
