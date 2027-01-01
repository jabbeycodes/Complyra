/**
 * T280 / D56 (founder ruling 2026-12-15) — the Void control on course
 * completions is HR/Admin-only and never on your own record:
 *
 *   - the shared rule canVoidTrainingCourseCompletion (seat-pinned, not a
 *     grant; self excluded for every seat);
 *   - the staff training profile (ProfileCourseCompletions) offers Void only
 *     to an HR/Admin seat looking at SOMEONE ELSE's standing completion;
 *   - the Training page's "My course completions" list carries no Void
 *     control at all — for a DSP, and for HR/Admin too (they are all your
 *     own records).
 *
 * The data layer (public.void_training_course_completion + the completions
 * guard trigger, 20261216130000) is the enforcement of record; pgTAP:
 * supabase/tests/training_course_void_hr_admin.sql.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/features/training/courseCompletionVoid.test.tsx
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../../data/DataProvider";
import { canVoidTrainingCourseCompletion, defaultPermissions } from "../../data/permissions";
import type {
  SessionUser,
  StaffTrainingProfile,
  TrainingCatalog,
  TrainingCourseCompletion,
} from "../../data/types";
import ProfileCourseCompletions from "./ProfileCourseCompletions";

const DSP_ID = "user-dsp";
const HR_ID = "user-hr";
const ADMIN_ID = "user-admin";
const HM_ID = "user-hm";

function session(userId: string, roleKey: string, extra: Record<string, boolean> = {}): SessionUser {
  return {
    userId,
    email: `${roleKey}@example.invalid`,
    username: roleKey,
    fullName: `Test ${roleKey}`,
    jobTitle: roleKey,
    role: (roleKey === "house_manager" ? "manager" : roleKey) as SessionUser["role"],
    roleKey,
    agencyId: "agency-1",
    agencyName: "Test agency",
    agencyCode: "TEST-MO",
    siteId: null,
    mustChangePassword: false,
    expiresOn: null,
    permissions: { ...defaultPermissions(roleKey), ...extra },
  } as unknown as SessionUser;
}

function completion(userId: string, over: Partial<TrainingCourseCompletion> = {}): TrainingCourseCompletion {
  return {
    id: `completion-${userId}`,
    agencyId: "agency-1",
    courseId: "course-1",
    userId,
    completedOn: "2026-12-10",
    courseTitle: "Medication basics",
    deliveryType: "self_paced",
    hoursCredited: 12,
    hoursWithHm: 0,
    trainerUserId: null,
    trainerName: null,
    attestation: "I completed the whole course",
    recordedByUserId: userId,
    recordedByName: "Test staff",
    recordedAt: "2026-12-10T15:00:00Z",
    voidedAt: null,
    voidedByUserId: null,
    voidReason: null,
    ...over,
  };
}

function profileFor(userId: string, rows: TrainingCourseCompletion[]): StaffTrainingProfile {
  return {
    userId,
    fullName: "Test staff",
    courseCompletions: rows,
    courseHours: { hoursTotal: 12, hoursWithHm: 0 },
  } as unknown as StaffTrainingProfile;
}

function renderProfile(viewer: SessionUser, profile: StaffTrainingProfile): string {
  const context = { api: {}, session: viewer } as unknown as DataContextValue;
  return renderToStaticMarkup(
    <DataContext.Provider value={context}>
      <ProfileCourseCompletions profile={profile} busy={false} run={() => {}} />
    </DataContext.Provider>,
  );
}

const hasVoidButton = (html: string) => />Void<\/button>/.test(html);

describe("T280 / D56: canVoidTrainingCourseCompletion", () => {
  it("allows HR and administrator seats on someone else's completion", () => {
    assert.equal(canVoidTrainingCourseCompletion(session(HR_ID, "hr"), completion(DSP_ID)), true);
    assert.equal(canVoidTrainingCourseCompletion(session(ADMIN_ID, "administrator"), completion(DSP_ID)), true);
  });
  it("refuses every other seat, even one granted training.manage_courses", () => {
    for (const roleKey of ["dsp", "house_manager", "program_manager", "nurse", "auditor"]) {
      const viewer = session(`user-${roleKey}-x`, roleKey, { "training.manage_courses": true });
      assert.equal(canVoidTrainingCourseCompletion(viewer, completion(DSP_ID)), false, roleKey);
    }
  });
  it("refuses a void of your own completion — HR and administrators included", () => {
    assert.equal(canVoidTrainingCourseCompletion(session(DSP_ID, "dsp"), completion(DSP_ID)), false);
    assert.equal(canVoidTrainingCourseCompletion(session(HR_ID, "hr"), completion(HR_ID)), false);
    assert.equal(canVoidTrainingCourseCompletion(session(ADMIN_ID, "administrator"), completion(ADMIN_ID)), false);
  });
});

describe("T280 / D56: staff training profile — Void control", () => {
  it("a DSP viewing their own completions sees no Void control (even on one they recorded)", () => {
    const html = renderProfile(session(DSP_ID, "dsp"), profileFor(DSP_ID, [completion(DSP_ID)]));
    assert.match(html, /Medication basics/, "the completion is still listed");
    assert.equal(hasVoidButton(html), false);
  });
  it("a House Manager who recorded the attendance sees no Void control", () => {
    const row = completion(DSP_ID, {
      deliveryType: "hm_led",
      hoursWithHm: 12,
      trainerUserId: HM_ID,
      trainerName: "Test HM",
      recordedByUserId: HM_ID,
    });
    const html = renderProfile(session(HM_ID, "house_manager"), profileFor(DSP_ID, [row]));
    assert.equal(hasVoidButton(html), false);
  });
  it("HR and the administrator see Void on another staff member's standing completion", () => {
    assert.equal(hasVoidButton(renderProfile(session(HR_ID, "hr"), profileFor(DSP_ID, [completion(DSP_ID)]))), true);
    assert.equal(
      hasVoidButton(renderProfile(session(ADMIN_ID, "administrator"), profileFor(DSP_ID, [completion(DSP_ID)]))),
      true,
    );
  });
  it("HR and the administrator see no Void on their own completion", () => {
    assert.equal(hasVoidButton(renderProfile(session(HR_ID, "hr"), profileFor(HR_ID, [completion(HR_ID)]))), false);
    assert.equal(
      hasVoidButton(renderProfile(session(ADMIN_ID, "administrator"), profileFor(ADMIN_ID, [completion(ADMIN_ID)]))),
      false,
    );
  });
  it("a voided completion stays visible with its reason and offers no Void", () => {
    const row = completion(DSP_ID, {
      voidedAt: "2026-12-11T10:00:00Z",
      voidedByUserId: HR_ID,
      voidReason: "Completed the wrong module",
    });
    const html = renderProfile(session(HR_ID, "hr"), profileFor(DSP_ID, [row]));
    assert.match(html, /voided: Completed the wrong module/);
    assert.equal(hasVoidButton(html), false);
  });
});

describe("T280 / D56: Training page — My course completions has no Void control", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let Panel: typeof import("./CourseCatalogPanel").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    for (const name of ["HTMLElement", "Element", "Node", "Event", "MouseEvent", "MutationObserver"]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    Panel = (await import("./CourseCatalogPanel")).default;
  });

  after(() => {
    dom.window.close();
  });

  async function renderPanel(viewer: SessionUser): Promise<HTMLElement> {
    const catalog: TrainingCatalog = {
      courses: [
        {
          id: "course-1",
          agencyId: "agency-1",
          title: "Medication basics",
          description: "",
          category: "Medication",
          creditHours: 12,
          deliveryType: "self_paced",
          status: "published",
        },
      ],
      assignments: [],
      completions: [completion(viewer.userId)],
    } as unknown as TrainingCatalog;
    const api = { getTrainingCatalog: async () => catalog };
    const context = { api, session: viewer, workspace: { staff: [] } } as unknown as DataContextValue;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await React.act(async () => {
      root.render(
        <DataContext.Provider value={context}>
          <Panel onSaved={() => {}} />
        </DataContext.Provider>,
      );
    });
    await React.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return host;
  }

  const myCompletionsList = (host: HTMLElement) =>
    [...host.querySelectorAll("details.catalog-history")].find((el) =>
      /My course completions/.test(el.querySelector("summary")?.textContent ?? ""),
    );

  for (const [label, viewer] of [
    ["a DSP", session(DSP_ID, "dsp")],
    ["HR", session(HR_ID, "hr")],
    ["the administrator", session(ADMIN_ID, "administrator")],
  ] as const) {
    it(`${label}: own completion listed, no Void control`, async () => {
      const host = await renderPanel(viewer);
      const list = myCompletionsList(host);
      assert.ok(list, "My course completions renders");
      assert.match(list.textContent ?? "", /Medication basics/);
      const voidButtons = [...list.querySelectorAll("button")].filter((b) => /void/i.test(b.textContent ?? ""));
      assert.equal(voidButtons.length, 0);
      assert.equal(list.querySelector('form[aria-label^="Void the completion"]'), null);
    });
  }
});
