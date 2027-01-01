import type { HrStore } from "./hrStore";
import type { ComplyraApi } from "./localApi";
import { plainNames } from "./plainText";

/**
 * T728: reads outside the workspace that only put names on a screen, so their
 * names are made plain here once instead of at every place that prints one.
 *
 * NOT here, on purpose: a read whose rows become a signed document
 * (listWeeklyChecklists, getStaffTrainingProfile, listCertificates,
 * getSignatureEvents, the consent and rights packets) or that says who is
 * signing (getSession). Those
 * must be sealed with the name exactly as stored; the screens that show them
 * use plainText() on the text itself.
 */
const DISPLAY_READS = new Set<keyof ComplyraApi>([
  "getIspData",
  "getSiteShiftNotes",
  "getMenuEntries",
  "getMenuEntryHistory",
  "listAloneTime",
  "getSiteAloneTime",
  "getMedDoseMarks",
  "getMedDoseMarksInRange",
  "listPrnDoses",
  "getControlledCount",
  "listLifeEvents",
  "listAppointments",
  "listHealthTrackEntries",
  "getHealthTrackAudit",
  "listHealthEntriesToReview",
  "listHouseCardEntries",
  "listPersonalSpendingEntries",
  "listMileageTrips",
  "certificatesExpiringSoon",
  "getMileageMonthlySummary",
  "getMileageYearlySummary",
  "getMileageYearlySummaryAllSites",
  "listQaSchedules",
  "listMyCertificateSubmissions",
  "listCertificateSubmissions",
  "listStaffNeedingClearance",
  "listMessageThreads",
  "getMessageThread",
  "listMessageContacts",
  "listIndividualMessageThreads",
  "listRecognitionPartners",
  "listRecognitionFeedback",
  "listRecognitionWinners",
  "listStaffAssignments",
  "listStaffAssignmentOptions",
  "listQaAudits",
  "listDischargeHistory",
  "listHouseGpsPins",
  // T777. The set call answers with the card it just changed.
  "getAdmissionOwner",
  "setAdmissionOwner",
  "getGerHandoff",
  "getGerOverdueNotices",
  "notifyGerOverdue",
]);
/** Every word in these is composed by the app from names, dates and titles. */
const COMPOSED_READS = new Set<keyof ComplyraApi>([
  "getSiteDueItems",
  "getShiftAccountability",
  "listNotifications",
  "getReadinessSources",
]);

/** The Employee Hub store's display reads. Its signatures keep the stored name (AS_SIGNED). */
const HUB_READS = new Set<keyof HrStore>([
  "getBinder",
  "listBinders",
  "listBinderDocuments",
  "getComplianceEvidence",
  "listMissedPunchReports",
  "listTimecardEvents",
]);

/**
 * The api the screens use. The api's own calls to itself are not affected, so
 * what it writes, checks and seals still uses the stored names.
 */
export function plainReads(api: ComplyraApi): ComplyraApi {
  return withPlainNames(api, DISPLAY_READS, COMPOSED_READS);
}

/** The same for the Employee Hub store. */
export function plainHubReads(store: HrStore): HrStore {
  return withPlainNames(store, HUB_READS);
}

function withPlainNames<T extends object>(source: T, display: Set<keyof T>, composed?: Set<keyof T>): T {
  const methods = new Map<PropertyKey, { member: unknown; method: unknown }>();
  return new Proxy(source, {
    get(target, field) {
      const member: unknown = Reflect.get(target, field, target);
      if (typeof member !== "function") return member;
      const known = methods.get(field);
      // A method replaced on the source (a test's stub) is wrapped afresh.
      if (known?.member === member) return known.method;
      const everyField = composed?.has(field as keyof T) ?? false;
      const method =
        everyField || display.has(field as keyof T)
          ? async (...args: unknown[]) => plainNames(await member.apply(target, args), everyField)
          : member.bind(target);
      methods.set(field, { member, method });
      return method;
    },
  });
}
