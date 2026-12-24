/**
 * T677: the files behind Print and Download on the binder and the board.
 * The PDF library loads only when someone prints.
 */
import { todayIso } from "../../data/chart";
import type { DerivedBinder } from "../../data/newHireBinder";
import { imageDataUrlForPdf } from "../../data/pdfImage";
import { ROLE_TEMPLATE_BY_KEY } from "../../data/permissions";
import type { BinderBoardPdfRow } from "../../pdf/binderPdf";

export interface PrintAgency {
  agencyName: string;
  logoUrl?: string | null;
}

export function binderRoleLabel(roleKey: string): string {
  return ROLE_TEMPLATE_BY_KEY[roleKey as keyof typeof ROLE_TEMPLATE_BY_KEY]?.name ?? roleKey;
}

async function brandFor(agency: PrintAgency) {
  return { agencyName: agency.agencyName, logoDataUrl: await imageDataUrlForPdf(agency.logoUrl) };
}

const printedOn = () => new Date().toLocaleString("en-US", {
  month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});

export async function binderFile(agency: PrintAgency, input: { staffName: string; roleKey: string; derived: DerivedBinder }) {
  const { binderPdfName, buildBinderPdf } = await import("../../pdf/binderPdf");
  const doc = buildBinderPdf({
    brand: await brandFor(agency), staffName: input.staffName, roleLabel: binderRoleLabel(input.roleKey),
    derived: input.derived, printedOn: printedOn(),
  });
  return { name: binderPdfName(input.staffName, todayIso()), blob: doc.output("blob") as Blob };
}

export async function binderBoardFile(agency: PrintAgency, input: {
  summary: string[]; showing: string; rows: BinderBoardPdfRow[]; includeChaseList: boolean;
}) {
  const { binderBoardPdfName, buildBinderBoardPdf } = await import("../../pdf/binderPdf");
  const doc = buildBinderBoardPdf({ ...input, brand: await brandFor(agency), printedOn: printedOn() });
  return { name: binderBoardPdfName(todayIso()), blob: doc.output("blob") as Blob };
}
