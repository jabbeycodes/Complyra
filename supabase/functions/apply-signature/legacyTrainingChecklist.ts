export type LegacyTrainingChecklist = {
  id: string;
  staff_user_id: string;
  items: Array<{ initialedAt?: string } | null>;
  staff_signed_at: string | null;
  staff_signature_mark: string | null;
  hm_signed_at: string | null;
  hm_signature_mark: string | null;
  updated_at: string;
};

function rejection(message: string, status: number, code: string) {
  return { message, status, code };
}

export function checkLegacyChecklistSigning(
  checklist: LegacyTrainingChecklist,
  staff: boolean,
  signerId: string,
  isHouseManager: boolean,
  imagePath: string,
) {
  if (staff) {
    if (signerId !== checklist.staff_user_id) {
      return rejection("Staff must sign their own training sheet.", 403, "not_line_owner");
    }
    if (!Array.isArray(checklist.items) || !checklist.items.length ||
        !checklist.items.every((line) => Boolean(line?.initialedAt))) {
      return rejection("Check off every training item before you sign.", 409, "lines_open");
    }
  } else {
    if (!isHouseManager) {
      return rejection("Only a house manager can counter-sign training.", 403, "not_hm");
    }
    if (signerId === checklist.staff_user_id) {
      return rejection("You can't countersign your own checklist.", 403, "self_countersign");
    }
    if (!checklist.staff_signed_at) {
      return rejection("Staff must sign this sheet before the house manager.", 409, "staff_first");
    }
  }

  const signedAt = staff ? checklist.staff_signed_at : checklist.hm_signed_at;
  const mark = staff ? checklist.staff_signature_mark : checklist.hm_signature_mark;
  // Only the signer whose adopted mark is already on the row can retry a
  // failed event insert. The unique event constraint handles completed stamps.
  if (signedAt && mark !== imagePath) {
    return rejection(
      staff ? "This sheet is already signed by staff." : "House manager already signed.",
      409,
      "already_signed",
    );
  }
  return null;
}

export function trainingSignaturePatch(
  fieldName: "staff_sign" | "hm_countersign",
  fullName: string,
  signaturePath: string,
  signedAt: string,
) {
  return fieldName === "staff_sign"
    ? {
        staff_signature_name: fullName,
        staff_signature_mark: signaturePath,
        staff_signed_at: signedAt,
      }
    : {
        hm_signature_name: fullName,
        hm_signature_mark: signaturePath,
        hm_signed_at: signedAt,
      };
}
