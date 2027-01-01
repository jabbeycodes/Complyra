import type { CoverSheetDocument } from "./coverSheet";

/** A completed sheet as HR's detail returns it (masked values only). */
export function completedDoc(overrides: Partial<CoverSheetDocument> = {}): CoverSheetDocument {
  return {
    id: "sheet-1",
    candidateId: "cand-1",
    employeeId: null,
    agencyName: "Evergreen Supports",
    candidateName: "Dana Reyes",
    position: "Direct Support Professional",
    state: "complete",
    section1: {
      rateOfPay: "16.50", workLocation: "Maple House", scheduleDetails: "Sat and Sun, 4PM-12AM",
      employmentType: "part_time", startDate: "2027-01-11", managerId: "mgr-1", managerName: "Morgan Hale", locked: true,
    },
    section2: {
      hiringManagerName: "Morgan Hale", interviewDate: "2026-12-10", metIndividualsAt: "Maple House",
      metIndividualsOn: "2026-12-11", locked: true,
    },
    section3: {
      lastName: "Reyes", firstName: "Dana", middleName: "Lee", otherNames: "Dana Lopez", address: "1 Elm St",
      cityStateZip: "Columbia, MO 65201", dlState: "MO", ssnMasked: "•••-••-6789", ssnLast4: "6789",
      dobMasked: "••/••/••••", dlNumberMasked: "••••3456", signaturePng: "data:image/png;base64,iVBORw0KGgo=",
      signedAt: "2026-12-13T18:00:00Z", sealValid: true, signed: true, signedOn: "2026-12-13", locked: true,
    },
    disclosure: {
      version: "2022-05-03", versionLabel: "Last Updated: 05/03/22",
      title: "Background Check Disclosure and Authorization Form",
      paragraphs: ["The facts set forth in my application for employment are true and complete.", "Evergreen Supports will order a \"consumer report\"", "p3", "p4", "p5"],
    },
    completedAt: "2026-12-13T18:00:01Z",
    fcsrClockStartedOn: "2026-12-13",
    updatedAt: "2026-12-13T18:00:01Z",
    ...overrides,
  };
}
