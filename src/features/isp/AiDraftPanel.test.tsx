import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { IspProgramView } from "../../data/shiftNotes";
import type { IspChartData } from "./useIspData";
import type { ShiftNoteDraft } from "../../data/aiShiftNote";
import { todayIso } from "../../data/chart";

/**
 * AI Phase 2 slice 1 in the real shift-note form: the DSP's words become a
 * checked draft, nothing reaches the note until the DSP taps, held-back
 * sentences show their untraced words, and the note is saved through the
 * existing Save with the draft linked.
 */

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function draftFixture(): ShiftNoteDraft {
  return {
    draftId: "draft-1",
    model: "gemini-3.5-flash-lite",
    summary: "She brushed her teeth after one reminder.",
    sentences: [
      {
        text: "She brushed her teeth after one reminder.",
        sources: [{ key: "S1", kind: "said", text: "brushed her teeth after one reminder" }],
        status: "accepted",
        confidence: "high",
        flags: [],
        untraced: [],
      },
      {
        text: "She watched TV in the living room.",
        sources: [{ key: "S2", kind: "said", text: "watched tv" }],
        status: "check",
        confidence: "low",
        flags: ["untraced_words"],
        untraced: ["living", "room"],
      },
      {
        text: "She ate dinner.",
        sources: [],
        status: "rejected",
        confidence: "low",
        flags: ["no_source"],
        untraced: ["dinner"],
      },
    ],
    taskSuggestions: [
      {
        taskId: "task-teeth",
        taskTitle: "Brushes teeth",
        levelId: "lvl-yes",
        levelCaption: "Yes",
        comment: "brushed her teeth",
        sources: [{ key: "S1", kind: "said", text: "brushed her teeth after one reminder" }],
        status: "accepted",
        confidence: "high",
        flags: [],
      },
    ],
    notMentionedTaskIds: ["task-shower"],
    followUps: ["Did she shower tonight?"],
    confidence: { level: "medium", score: 0.7, reasons: ["1 sentence held back for you to check."] },
    segments: [
      { key: "S1", text: "brushed her teeth after one reminder" },
      { key: "S2", text: "watched tv" },
    ],
    namesReplacedInInput: 0,
    counts: { accepted: 1, check: 1, rejected: 1, suggestions: 1, suggestionsRejected: 0 },
  };
}

describe("AI draft panel in the shift-note form", () => {
  let dom: JSDOM;
  let React: typeof import("react");
  let createRoot: typeof import("react-dom/client").createRoot;
  let ShiftNoteSection: typeof import("./ShiftNoteSection").default;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const setGlobal = (name: string, value: unknown) =>
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    // The form now sits under the plan's collapsible goal list.
    setGlobal("HTMLFieldSetElement", dom.window.HTMLFieldSetElement);
    dom.window.Element.prototype.getAnimations = () => [];
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    React = await import("react");
    ({ createRoot } = await import("react-dom/client"));
    ShiftNoteSection = (await import("./ShiftNoteSection")).default;
  });

  after(() => dom.window.close());

  function program(): IspProgramView {
    const year = Number(todayIso().slice(0, 4)); // the agency's year, not the test machine's
    const levels = [
      { id: "lvl-yes", caption: "Yes", shortLabel: "Y", reportable: true, sortOrder: 0 },
      { id: "lvl-no", caption: "No", shortLabel: "N", reportable: true, sortOrder: 1 },
    ];
    return {
      id: "prog-1", agencyId: "agency-1", individualId: "ind-1", planYear: String(year), name: "ISP",
      effectiveOn: `${year}-01-01`, expiresOn: `${year}-12-31`, schedule: "per_shift", maxEntriesPerDay: 3,
      scoringMethodId: "method-1", status: "approved", approvedBy: "pm", approvedByName: "PM",
      approvedAt: `${year}-01-02T00:00:00.000Z`, createdBy: "pm", createdByName: "PM",
      createdAt: `${year}-01-01T00:00:00.000Z`, updatedAt: `${year}-01-02T00:00:00.000Z`,
      goalService: "Daily living skills", completionCriteria: "", scheduleComment: "",
      tasks: [
        { id: "task-teeth", programId: "prog-1", title: "Brushes teeth", instructions: "", sortOrder: 0 },
        { id: "task-shower", programId: "prog-1", title: "Showers", instructions: "", sortOrder: 1 },
      ],
      scoringMethod: { id: "method-1", agencyId: "agency-1", name: "Y/N", levels, createdBy: "pm", createdByName: "PM", createdAt: "" },
    };
  }

  async function render(apiOver: Partial<Record<string, unknown>>) {
    const act = React.act;
    const saves: Array<Record<string, unknown>> = [];
    const drafts: Array<Record<string, unknown>> = [];
    const api = {
      listFallPrompts: async () => [],
      getMySignature: async () => ({ signaturePath: "u/s.png", initialsPath: "u/i.png", adoptedAt: "", consentAt: "", consentTextVersion: "v1" }),
      getSignatureImageUrl: async () => PNG_1X1,
      listAloneTime: async () => [],
      saveShiftNote: async (input: Record<string, unknown>) => {
        saves.push(input);
        return "note-1";
      },
      getNoteDraftingStatus: async () => ({ enabled: true, capReached: false }),
      draftShiftNote: async (input: Record<string, unknown>) => {
        drafts.push(input);
        return draftFixture();
      },
      ...apiOver,
    } as unknown as ComplyraApi;
    const data: IspChartData = { programs: [program()], scoringMethods: [], notes: [] };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(ShiftNoteSection, {
          individualId: "ind-1", data, api, runIsp: async (a: () => Promise<unknown>) => { await a(); return true; },
          session: { userId: "user-1", roleKey: "dsp", fullName: "Dee Staffer", agencyId: "agency-1" } as SessionUser, canEnter: true, canConfigure: false, defaultLocation: "Maple House",
          staffTitle: "DSP", staffName: "Dee Staffer", legalName: "Indy Sample", dateOfBirth: "1990-01-01",
          defaultWaiverService: "Individualized Supported Living",
        }),
      );
    });
    const click = async (label: string) => {
      const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
      assert.ok(button, `button "${label}"`);
      await act(async () => {
        button!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 10));
      });
    };
    const type = async (selector: string, value: string) => {
      const el = container.querySelector<HTMLTextAreaElement | HTMLInputElement>(selector);
      assert.ok(el, selector);
      await act(async () => {
        const proto = el instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
        el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    };
    await click("New shift note");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    const unmount = () => act(async () => root.unmount());
    return { act, container, click, type, saves, drafts, unmount };
  }

  it("drafts from the DSP's words, fills only on tap, and saves with the draft linked", async () => {
    const { container, click, type, saves, drafts } = await render({});
    await click("Draft with AI from your words");
    const draftButton = [...container.querySelectorAll("button")].find((b) => b.textContent === "Draft note") as HTMLButtonElement;
    assert.equal(draftButton.disabled, true, "needs a few words first");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder\nwatched tv");
    await click("Draft note");
    assert.equal(drafts[0].inputText, "brushed her teeth after one reminder\nwatched tv");
    assert.equal(drafts[0].inputMode, "typed");
    const text = container.textContent ?? "";
    assert.match(text, /Word check: some held back/);
    assert.match(text, /Check before adding/);
    assert.deepEqual([...container.querySelectorAll("mark")].map((m) => m.textContent), ["living", "room"]);
    assert.match(text, /1 sentence was left out/);
    assert.ok(!text.includes("She ate dinner."), "a left-out sentence is never shown as draft text");
    assert.match(text, /Not in what you said/);
    assert.match(text, /Showers/);
    const note = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Progress note"]')!.value;
    assert.equal(note(), "", "nothing reaches the note before the DSP taps");

    await click("Put draft in the note");
    assert.equal(note(), "She brushed her teeth after one reminder.");
    await click("Use this score");
    const yes = container.querySelector<HTMLInputElement>('[aria-label="Score for Brushes teeth"] input[type="radio"]');
    assert.equal(yes?.checked, true);

    // Pin a past begin time so the existing timing rule allows the save.
    await type('input[aria-label="Begin time"]', "00:00");
    const form = container.querySelector("form")!;
    await (async () => {
      const act = React.act;
      await act(async () => {
        form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 10));
      });
    })();
    assert.equal(saves.length, 1);
    assert.equal(saves[0].aiDraftId, "draft-1");
    assert.equal(saves[0].summary, "She brushed her teeth after one reminder.");
    assert.deepEqual(saves[0].scores, [{ taskId: "task-teeth", levelId: "lvl-yes", comment: "brushed her teeth" }]);
  });

  it("warns when the note text names someone after AI drafting", async () => {
    const { container, click, type } = await render({});
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
    await click("Draft note");
    await click("Put draft in the note");
    await type('textarea[aria-label="Progress note"]', "Indy brushed her teeth.");
    assert.match(container.textContent ?? "", /This note names someone/);
  });

  it("discard takes every piece of AI text back out — AI text is never signed without its link", async () => {
    const { container, click, type, saves } = await render({});
    const note = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Progress note"]')!.value;
    await type('textarea[aria-label="Progress note"]', "Typed before drafting.");
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
    await click("Draft note");
    await click("Add to the note text");
    await click("Use this score");
    assert.equal(note(), "Typed before drafting. She brushed her teeth after one reminder.");
    await click("Discard draft and take its text out of the note");
    assert.equal(note(), "Typed before drafting.", "the DSP's own text is kept, the AI text is gone");
    const yes = container.querySelector<HTMLInputElement>('[aria-label="Score for Brushes teeth"] input[type="radio"]');
    assert.equal(yes?.checked, false, "the AI score is gone too");
    await type('input[aria-label="Begin time"]', "00:00");
    await React.act(async () => {
      container.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].aiDraftId, undefined, "nothing from the draft is left, so nothing links to it");
  });

  it("closing the panel keeps AI text linked; it can still be taken out later", async () => {
    const { container, click, type, saves } = await render({});
    const note = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Progress note"]')!.value;
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
    await click("Draft note");
    await click("Put draft in the note");
    await click("Close");
    assert.equal(note(), "She brushed her teeth after one reminder.");
    assert.match(container.textContent ?? "", /saved linked to that draft/);
    await type('input[aria-label="Begin time"]', "00:00");
    await React.act(async () => {
      container.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(saves[0].aiDraftId, "draft-1", "AI text in the note is saved with its draft link");
  });

  it("a note links to one draft: a second draft cannot be mixed into text from the first", async () => {
    let n = 0;
    const second = (): ShiftNoteDraft => ({
      ...draftFixture(),
      draftId: "draft-2",
      summary: "She watched TV.",
      sentences: [{ text: "She watched TV.", sources: [{ key: "S1", kind: "said", text: "watched tv" }], status: "accepted", confidence: "high", flags: [], untraced: [] }],
      taskSuggestions: [{ ...draftFixture().taskSuggestions[0], levelId: "lvl-no", levelCaption: "No", comment: "" }],
    });
    const { container, click, type, saves, drafts } = await render({
      draftShiftNote: async (input: Record<string, unknown>) => {
        drafts.push(input);
        n += 1;
        return n === 1 ? draftFixture() : second();
      },
    });
    const note = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Progress note"]')!.value;
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
    await type('textarea[aria-label="Progress note"]', "Typed first.");
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder\nwatched tv");
    await click("Draft note");
    await click("Add to the note text");
    assert.equal(note(), "Typed first. She brushed her teeth after one reminder.");
    // Draft 1's text is in the note: drafting again is blocked …
    assert.equal(button("Draft again")?.disabled, true, "no second draft while draft 1's text is in the note");
    assert.match(container.textContent ?? "", /a note links to one draft/);
    // … also after closing and reopening the panel.
    await click("Close");
    await click("Draft with AI from your words");
    assert.equal(button("Draft note")?.disabled, true, "reopening does not get around the block");
    assert.equal(drafts.length, 1);

    // The explicit replace: draft 1's text comes out, then draft 2 can be made and used.
    await click("Take the AI text out to draft again");
    assert.equal(note(), "Typed first.", "every piece of draft 1 is out before draft 2");
    await click("Draft note");
    assert.equal(drafts.length, 2);
    await click("Use this score");
    await type('input[aria-label="Begin time"]', "00:00");
    await React.act(async () => {
      container.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].aiDraftId, "draft-2");
    assert.equal(saves[0].summary, "Typed first.", "no text from draft 1 is signed under draft 2's link");
    assert.deepEqual(saves[0].scores, [{ taskId: "task-teeth", levelId: "lvl-no", comment: "" }]);
  });

  it("the name reminder uses the scrubber's full list (server check), not just two names", async () => {
    const checks: string[] = [];
    const { container, click, type } = await render({
      checkNoteNames: async (input: { text: string }) => {
        checks.push(input.text);
        return /Fargo/.test(input.text) ? ["peer"] : [];
      },
    });
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
    await click("Draft note");
    await click("Put draft in the note");
    await type('textarea[aria-label="Progress note"]', "She and Fargo brushed their teeth.");
    await React.act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    assert.ok(checks.some((t) => t.includes("Fargo")), "the note text went to the full-list check");
    assert.match(container.textContent ?? "", /This note names someone/);
  });

  /** The panel by itself, as each of the two note forms shows it. */
  async function renderPanel(variant: "desktop" | "mobile", getNoteDraftingStatus: unknown) {
    const AiDraftPanel = (await import("./AiDraftPanel")).default;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await React.act(async () => {
      root.render(
        React.createElement(AiDraftPanel, {
          api: { getNoteDraftingStatus } as unknown as ComplyraApi,
          individualId: "ind-1", programId: "prog-1", tasks: [], currentSummary: "", variant, inserted: false,
          onUseSummary() {}, onUseScore() {}, onDraftUsed: () => true, onDiscardInserted() {},
        }),
      );
      await new Promise((r) => setTimeout(r, 10));
    });
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    return { container, button };
  }

  const LAUNCH = "Draft with AI from your words";
  const GATES: Array<{ name: string; status: () => Promise<unknown>; launch: boolean; says?: RegExp }> = [
    { name: "on, under the cap", status: async () => ({ enabled: true, capReached: false }), launch: true },
    { name: "off for the agency", status: async () => ({ enabled: false, capReached: false }), launch: false, says: /AI drafting is not turned on for your agency.*Type the note as usual.*administrator can ask Complyrer/ },
    { name: "cap reached", status: async () => ({ enabled: true, capReached: true }), launch: false, says: /reached this month's AI drafting limit/ },
    { name: "role cannot enter notes", status: async () => ({ enabled: false, capReached: false, reason: "role" }), launch: false, says: /Your role cannot enter shift notes/ },
    { name: "status could not be read", status: async () => { throw new Error("Failed to fetch"); }, launch: false, says: /could not check.*AI drafting.*Type the note as usual/i },
    { name: "still checking", status: () => new Promise(() => {}), launch: false, says: /Checking AI drafting/ },
  ];
  for (const variant of ["desktop", "mobile"] as const) {
    for (const gate of GATES) {
      it(`${variant}: ${gate.name} — the button or a plain reason, never nothing`, async () => {
        const { container, button } = await renderPanel(variant, gate.status);
        assert.equal(Boolean(button(LAUNCH)), gate.launch);
        if (!gate.says) return;
        const notice = container.querySelector('[role="status"]');
        assert.match(notice?.textContent ?? "", gate.says);
        assert.ok(notice?.querySelector("svg"), "an icon goes with the words");
      });
    }
  }

  it("a failed check can be tried again without leaving the note", async () => {
    let calls = 0;
    const { container, button } = await renderPanel("desktop", async () => {
      calls += 1;
      if (calls === 1) throw new Error("Failed to fetch");
      return { enabled: true, capReached: false };
    });
    await React.act(async () => {
      button("Check again")!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(calls, 2);
    assert.ok(button(LAUNCH));
    assert.doesNotMatch(container.textContent ?? "", /could not check/i);
  });

  it("with drafting off, the real note form explains it and the note still saves", async () => {
    const { container, type, saves } = await render({ getNoteDraftingStatus: async () => ({ enabled: false, capReached: false }) });
    assert.match(container.textContent ?? "", /AI drafting is not turned on for your agency/);
    await type('textarea[aria-label="Progress note"]', "She set the table.");
    await type('input[aria-label="Begin time"]', "00:00");
    await React.act(async () => {
      container.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(saves.length, 1);
    assert.equal(saves[0].aiDraftId, undefined);
  });

  it("dictating after typing keeps the typed words and sends the words as voice input", async () => {
    const { dictationEnv } = await import("./dictation");
    const saved = { ...dictationEnv };
    let live: { onresult: ((e: unknown) => void) | null; onend: (() => void) | null } | null = null;
    class FakeRecognition {
      lang = ""; continuous = false; interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      static available = async () => "available";
      constructor() { live = this; }
      start() {}
      stop() { this.onend?.(); }
      abort() {}
    }
    // processLocally lives on the prototype in Chrome's on-device recogniser.
    Object.defineProperty(FakeRecognition.prototype, "processLocally", { value: false, writable: true });
    dictationEnv.isNative = () => false;
    dictationEnv.webCtor = () => FakeRecognition as never;
    try {
      const { container, click, type, act, drafts } = await render({});
      await click("Draft with AI from your words");
      await type('textarea[aria-label="Your words"]', "brushed her teeth");
      await click("Dictate");
      assert.ok(live, "the on-device recogniser started");
      await act(async () => {
        live!.onresult?.({ results: [Object.assign([{ transcript: "after one reminder then watched tv" }], { isFinal: true })] });
      });
      await click("Stop");
      const words = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your words"]')!.value;
      assert.equal(words, "brushed her teeth\nafter one reminder then watched tv", "stopping keeps what was typed first");
      await click("Draft note");
      assert.equal(drafts[0].inputMode, "voice");
      assert.equal(drafts[0].inputText, words);
    } finally {
      Object.assign(dictationEnv, saved);
    }
  });

  /** The panel open in the form, with a recogniser the test drives by hand. */
  async function withRecognizer(
    run: (h: Awaited<ReturnType<typeof render>> & {
      made: Array<{ aborted: boolean; stops: number; hear(text: string, isFinal?: boolean): void; fail(error?: string): void }>;
      button(label: string): HTMLButtonElement | undefined;
      words(): HTMLTextAreaElement;
      waitFor(ms?: number): Promise<void>;
    }) => Promise<void>,
    opts: { available?: () => Promise<string>; install?: () => Promise<boolean>; api?: Partial<Record<string, unknown>> } = {},
  ) {
    const { dictationEnv } = await import("./dictation");
    const saved = { ...dictationEnv };
    const made: Recognizer[] = [];
    class Recognizer {
      aborted = false;
      stops = 0;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      static available = opts.available ?? (async () => "available");
      static install = opts.install;
      constructor() { made.push(this); }
      start() {}
      stop() { this.stops += 1; }
      abort() { this.aborted = true; this.onend?.(); }
      hear(text: string, isFinal = true) { this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] }); }
      fail(error?: string) { if (error) this.onerror?.({ error }); this.onend?.(); }
    }
    Object.defineProperty(Recognizer.prototype, "processLocally", { value: false, writable: true });
    dictationEnv.isNative = () => false;
    dictationEnv.webCtor = () => Recognizer as never;
    // Nothing but the drafting API may carry words off the device.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => assert.fail("dictation must not make a network request")) as never;
    try {
      const h = await render(opts.api ?? {});
      await h.click("Draft with AI from your words");
      const button = (label: string) => [...h.container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
      const words = () => h.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your words"]')!;
      const waitFor = (ms = 10) => h.act(async () => { await new Promise((r) => setTimeout(r, ms)); });
      await run({ ...h, made, button, words, waitFor });
    } finally {
      globalThis.fetch = realFetch;
      Object.assign(dictationEnv, saved);
    }
  }

  it("a refused microphone leaves a plain way forward, and typing still makes the draft", async () => {
    await withRecognizer(async ({ made, act, click, type, button, words, container, drafts }) => {
      await click("Dictate");
      await act(async () => made[0].fail("not-allowed"));
      assert.match(container.querySelector('[role="alert"]')?.textContent ?? "", /Turn it on in your device settings.*type your notes instead/);
      assert.ok(button("Dictate"), "not stuck on Stop");
      assert.equal(words().readOnly, false);
      await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
      await click("Draft note");
      assert.equal(drafts[0].inputMode, "typed", "nothing was dictated");
    });
  });

  it("listening that ends by itself says so, keeps the words, and dictation can go on", async () => {
    await withRecognizer(async ({ made, act, click, button, words, container, drafts }) => {
      await click("Dictate");
      assert.match(container.textContent ?? "", /Listening…/);
      await act(async () => made[0].hear("brushed her teeth"));
      await act(async () => made[0].fail());
      assert.doesNotMatch(container.textContent ?? "", /Listening…/);
      assert.match(container.textContent ?? "", /Dictation stopped\. Tap Dictate to keep going, or type the rest\./);
      assert.equal(container.querySelector('[role="alert"]'), null, "going quiet is not an error");
      await click("Dictate");
      await act(async () => made[1].hear("then watched tv"));
      assert.equal(words().value, "brushed her teeth\nthen watched tv");
      assert.ok(button("Stop"));
      assert.equal(drafts.length, 0, "no words leave the device while dictating");
    });
  });

  it("Draft note while listening sends the last words too", async () => {
    await withRecognizer(async ({ made, act, click, waitFor, words, drafts }) => {
      await click("Dictate");
      await act(async () => made[0].hear("brushed her teeth after one", false));
      await click("Draft note");
      assert.equal(made[0].stops, 1);
      assert.equal(drafts.length, 0, "waits for the recogniser to finish");
      await act(async () => {
        made[0].hear("brushed her teeth after one reminder");
        made[0].fail();
      });
      await waitFor();
      assert.equal(drafts[0].inputText, "brushed her teeth after one reminder");
      assert.equal(drafts[0].inputMode, "voice");
      assert.equal(words().value, "brushed her teeth after one reminder");
    });
  });

  it("closing while Draft note waits for the last words sends nothing and shows no draft later", async () => {
    await withRecognizer(async ({ made, act, click, waitFor, button, words, container, drafts }) => {
      await click("Dictate");
      await act(async () => made[0].hear("brushed her teeth after one", false));
      await click("Draft note");
      assert.equal(made[0].stops, 1, "waiting for the recogniser");
      await click("Close");
      await act(async () => {
        made[0].hear("brushed her teeth after one reminder");
        made[0].fail();
      });
      await waitFor();
      assert.equal(drafts.length, 0, "a closed panel sends nothing and spends nothing");
      await click("Draft with AI from your words");
      assert.ok(!container.querySelector(".ai-draft-result"), "no draft came back");
      assert.equal(words().value, "brushed her teeth after one", "what was heard before closing is kept");
      assert.equal(button("Draft note")?.disabled, false, "not stuck on Drafting…");
      // A new tap is a new draft, from what is in the box.
      await click("Draft note");
      assert.equal(drafts.length, 1);
      assert.ok(container.querySelector(".ai-draft-result"));
    });
  });

  it("leaving the form while Draft note waits for the last words sends nothing", async () => {
    await withRecognizer(async ({ made, act, click, waitFor, drafts, unmount }) => {
      await click("Dictate");
      await act(async () => made[0].hear("brushed her teeth after one", false));
      await click("Draft note");
      await unmount();
      made[0].fail();
      await waitFor();
      assert.equal(drafts.length, 0);
    });
  });

  it("a draft or an error that arrives after closing stays out; only the newest request shows", async () => {
    const sent: Array<{ resolve(d: ShiftNoteDraft): void; reject(e: Error): void }> = [];
    const { act, container, click, type } = await render({
      draftShiftNote: () => new Promise<ShiftNoteDraft>((resolve, reject) => sent.push({ resolve, reject })),
    });
    const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    const settle = (run: () => void) => act(async () => { run(); await new Promise((r) => setTimeout(r, 10)); });
    const reopen = async () => { await click("Close"); await click("Draft with AI from your words"); };
    const result = () => container.querySelector(".ai-draft-result");
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");

    // Closed, answered while closed, reopened.
    await click("Draft note");
    await click("Close");
    await settle(() => sent[0].resolve(draftFixture()));
    await click("Draft with AI from your words");
    assert.ok(!result(), "the late draft does not come back");
    assert.ok(!button("Drafting…"));

    // Closed and reopened, then a second request: the first one's answer changes nothing.
    await click("Draft note");
    await reopen();
    await click("Draft note");
    await settle(() => sent[1].resolve({ ...draftFixture(), draftId: "stale" }));
    assert.ok(!result(), "an older answer is not shown");
    assert.ok(button("Drafting…"), "still waiting for the newest one");
    await settle(() => sent[2].resolve(draftFixture()));
    assert.ok(result());

    // A failure from a closed request is not shown either.
    await reopen();
    await click("Draft note");
    await reopen();
    await settle(() => sent[3].reject(new Error("too late")));
    assert.ok(!container.querySelector('[role="alert"]'));
  });

  it("a second tap on Stop does not start listening again", async () => {
    await withRecognizer(async ({ made, act, click, waitFor, button }) => {
      await click("Dictate");
      await click("Stop");
      await click("Stop");
      assert.equal(made.length, 1);
      await act(async () => made[0].fail());
      await waitFor();
      assert.ok(button("Dictate"));
    });
  });

  it("closing while the microphone is starting never leaves it on; typing is open meanwhile", async () => {
    let installed: (ok: boolean) => void = () => {};
    await withRecognizer(
      async ({ made, click, type, waitFor, button, words, container }) => {
        await click("Dictate");
        assert.match(container.textContent ?? "", /Getting the microphone ready…/);
        await click("Dictate");
        await type('textarea[aria-label="Your words"]', "typed while waiting");
        await click("Close");
        installed(true);
        await waitFor();
        assert.equal(made.length, 1, "one tap, one recogniser");
        assert.equal(made[0].aborted, true, "turned off as soon as it was ready");
        await click("Draft with AI from your words");
        assert.ok(button("Dictate"));
        assert.equal(words().value, "typed while waiting");
      },
      { available: async () => "downloadable", install: () => new Promise((resolve) => { installed = resolve; }) },
    );
  });

  it("words typed while the microphone was starting are kept above the transcript", async () => {
    let installed: (ok: boolean) => void = () => {};
    await withRecognizer(
      async ({ made, act, click, type, waitFor, words }) => {
        await click("Dictate");
        await type('textarea[aria-label="Your words"]', "she ate lunch");
        installed(true);
        await waitFor();
        assert.equal(words().readOnly, true, "an edit now would be overwritten");
        await act(async () => made[0].hear("then watched tv"));
        assert.equal(words().value, "she ate lunch\nthen watched tv");
      },
      { available: async () => "downloadable", install: () => new Promise((resolve) => { installed = resolve; }) },
    );
  });

  it("phone: the box is locked from the first words heard, before the microphone reports ready", async () => {
    const { dictationEnv } = await import("./dictation");
    const saved = { ...dictationEnv };
    const listeners: Record<string, (e: unknown) => void> = {};
    let ready: () => void = () => {};
    dictationEnv.isNative = () => true;
    dictationEnv.plugin = async () =>
      ({
        available: async () => ({ available: true }),
        isOnDeviceRecognitionAvailable: async () => ({ available: true }),
        requestPermissions: async () => ({ speechRecognition: "granted" }),
        addListener: async (name: string, fn: (e: unknown) => void) => {
          listeners[name] = fn;
          return { remove: async () => undefined };
        },
        start: () => new Promise<void>((resolve) => { ready = resolve; }),
        stop: async () => undefined,
      }) as never;
    try {
      const { act, container, click, type, unmount } = await render({});
      const words = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your words"]')!;
      await click("Draft with AI from your words");
      await click("Dictate");
      assert.equal(words().readOnly, false, "typing is open until words arrive");
      await type('textarea[aria-label="Your words"]', "typed first");
      await act(async () => listeners.partialResults({ matches: ["she ate lunch"] }));
      assert.equal(words().readOnly, true, "the next words would overwrite an edit made now");
      await act(async () => { ready(); await new Promise((r) => setTimeout(r, 10)); });
      assert.equal(words().readOnly, true);
      assert.equal(words().value, "typed first\nshe ate lunch");
      await act(async () => listeners.listeningState({ state: "stopped", sessionId: undefined, reason: "silence" }));
      assert.equal(words().readOnly, false, "open again once listening ends");
      await unmount();
    } finally {
      Object.assign(dictationEnv, saved);
    }
  });

  it("where speech cannot stay on the device, there is no Dictate button and the reason says to type", async () => {
    await withRecognizer(
      async ({ button, container, made }) => {
        assert.equal(button("Dictate"), undefined);
        assert.match(container.textContent ?? "", /dictation is off here\. Type your notes instead\./);
        assert.equal(made.length, 0);
      },
      { available: async () => "unavailable" },
    );
  });

  it("shows the server's plain refusal and keeps the DSP's words", async () => {
    const { container, click, type } = await render({
      draftShiftNote: async () => {
        throw new Error("AI drafting is off for your agency. Type the note as usual.");
      },
    });
    await click("Draft with AI from your words");
    await type('textarea[aria-label="Your words"]', "brushed her teeth after one reminder");
    await click("Draft note");
    assert.match(container.textContent ?? "", /AI drafting is off for your agency/);
    assert.equal(container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your words"]')!.value, "brushed her teeth after one reminder");
  });
});
