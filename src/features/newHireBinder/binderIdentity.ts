/**
 * T569 / T570: identity rows in the New Hire Binder.
 *
 * The driver's license copy is a "certificate" item (its dates come from
 * the certificate of record), but it also takes an uploaded copy under its
 * own identity-class key, served only through the authenticated download
 * route. And a license copy that was filed in the wrong slot (the sim found
 * one under "Motor vehicle record") is pointed out so HR can use it here.
 */
import { isIdentityDocumentKey } from "../../data/documentClasses";
import type { BinderDocument, BinderTemplateItem } from "../../data/newHireBinder";

/** Items whose row offers upload / view / verify of a wallet file. */
export function walletCapableItem(item: Pick<BinderTemplateItem, "kind" | "key">): boolean {
  return item.kind === "document" || (item.kind === "certificate" && isIdentityDocumentKey(item.key));
}

const LICENSE_FILE = /driver|licen[cs]e/i;

/**
 * A file in ANOTHER slot whose name says it is this item's document — for
 * the license row, a file named like a driver's license. Only identity
 * certificate items look (the license); null when nothing matches.
 */
export function misfiledCopyFor(
  item: Pick<BinderTemplateItem, "kind" | "key">,
  documents: readonly BinderDocument[],
): BinderDocument | null {
  if (item.kind !== "certificate" || !/drivers?-licen[cs]e/.test(item.key.toLowerCase().replace(/_/g, "-"))) {
    return null;
  }
  return documents.find((doc) => doc.itemKey !== item.key && LICENSE_FILE.test(doc.fileName)) ?? null;
}
