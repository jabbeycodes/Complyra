import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { DataContextValue } from "../../data/DataProvider";
import type { AppointmentDraft } from "../../data/appointments";

/**
 * X9 regression: the Appointments month calendar is the app's only
 * day-grid date picker (every other date field is a native
 * <input type="date">). A clicked day must apply:
 *  - with the New appointment form open, the clicked day becomes the
 *    form's Date (it used to throw the form away instead);
 *  - a day outside the From–To window (e.g. next month) lists that
 *    day's visits (it used to say "No caseload appointments on this
 *    day" because the day list was still clipped to the window).
 * Also pins the appointment Start/End time fields: an exact typed time
 * ("2:45 PM", "14:45") is taken, and the spinner keys still step it.
 */

let dom: JSDOM;
let React: typeof import("react");
let createRoot: typeof import("react-dom/client").createRoot;
let DataContext: typeof import("../../data/DataProvider").DataContext;
let AppointmentsPage: typeof import("./AppointmentsPage").default;
let LocalApi: typeof import("../../data/localApi").LocalApi;
let MemoryStore: typeof import("../../data/localApi").MemoryStore;
let createEvergreenSeed: typeof import("../../data/seed").createEvergreenSeed;
let centralTodayIso: typeof import("../../data/menuRecords").centralTodayIso;
let addCalendarDays: typeof import("../../data/appointments").addCalendarDays;

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

before(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  setGlobal("navigator", dom.window.navigator);
  for (const name of [
    "HTMLElement",
    "HTMLCanvasElement",
    "Element",
    "Node",
    "ShadowRoot",
    "DocumentFragment",
    "HTMLInputElement",
    "HTMLButtonElement",
    "HTMLAnchorElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "HTMLFieldSetElement",
    "HTMLFormElement",
    "HTMLLabelElement",
    "HTMLOptionElement",
    "HTMLDetailsElement",
    "MutationObserver",
    "CustomEvent",
    "Event",
    "InputEvent",
    "MouseEvent",
    "PointerEvent",
    "KeyboardEvent",
    "FocusEvent",
    "NodeFilter",
    "AbortController",
    "AbortSignal",
    "localStorage",
    "sessionStorage",
  ]) {
    const value = (dom.window as unknown as Record<string, unknown>)[name];
    if (value !== undefined) setGlobal(name, value);
  }
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const win = dom.window as unknown as {
    HTMLElement: { prototype: Record<string, unknown> };
    Element: { prototype: Record<string, unknown> };
  };
  win.HTMLElement.prototype.showPopover = function () {};
  win.HTMLElement.prototype.hidePopover = function () {};
  win.Element.prototype.getAnimations = () => [];
  win.Element.prototype.scrollIntoView = function () {};
  win.Element.prototype.checkVisibility = () => true;
  win.Element.prototype.getClientRects = () => [];
  dom.window.document.elementFromPoint = () => null;
  dom.window.document.elementsFromPoint = () => [];
  if (typeof dom.window.matchMedia !== "function") {
    setGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));
    (dom.window as unknown as { matchMedia: unknown }).matchMedia = (
      globalThis as unknown as { matchMedia: unknown }
    ).matchMedia;
  }
  setGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  React = await import("react");
  ({ createRoot } = await import("react-dom/client"));
  ({ DataContext } = await import("../../data/DataProvider"));
  AppointmentsPage = (await import("./AppointmentsPage")).default;
  ({ LocalApi, MemoryStore } = await import("../../data/localApi"));
  ({ createEvergreenSeed } = await import("../../data/seed"));
  ({ centralTodayIso } = await import("../../data/menuRecords"));
  ({ addCalendarDays } = await import("../../data/appointments"));
});

after(() => {
  dom.window.close();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function renderPage(
  prepare?: (api: InstanceType<typeof LocalApi>) => Promise<void>,
) {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const session = await api.signIn({
    agencyCode: "EVERGREEN-MO",
    username: "sarah.mitchell",
    password: "Evergreen!demo1",
  });
  await prepare?.(api);
  const created: (AppointmentDraft & { individualId: string })[] = [];
  const originalCreate = api.createAppointment.bind(api);
  api.createAppointment = async (input) => {
    created.push(input);
    return originalCreate(input);
  };
  let workspace = await api.loadWorkspace(session);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const draw = () =>
    React.createElement(
      DataContext.Provider,
      {
        value: {
          api,
          session,
          workspace,
          loading: false,
          loadStalled: false,
          error: "",
          usingHostedBackend: false,
          signIn: async () => {},
          changePassword: async () => {},
          signOut: async () => {},
          deleteAccount: async () => {},
          refresh: async () => {
            workspace = await api.loadWorkspace(session);
            root.render(draw());
          },
        } as DataContextValue,
      },
      React.createElement(AppointmentsPage, { onOpenPerson: () => {} }),
    );
  await React.act(async () => {
    root.render(draw());
    await settle();
  });
  return { api, root, container, created };
}

async function click(element: Element) {
  await React.act(async () => {
    (element as HTMLElement).click();
    await settle();
  });
}

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
}

async function type(input: HTMLInputElement, value: string) {
  await React.act(async () => {
    input.focus();
    setNativeValue(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    await settle();
  });
}

async function key(input: HTMLInputElement, keyName: string) {
  await React.act(async () => {
    input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true }),
    );
    await settle();
  });
}

async function blur(input: HTMLInputElement) {
  await React.act(async () => {
    input.blur();
    input.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
    await settle();
  });
}

function dayCell(container: Element, iso: string) {
  const day = Number(iso.slice(8));
  const label = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(Date.parse(`${iso}T12:00:00`));
  const cell = [...container.querySelectorAll<HTMLButtonElement>('[role="gridcell"]')].find(
    (button) => button.getAttribute("aria-label")?.startsWith(`${label},`),
  );
  assert.ok(cell, `calendar shows a cell for ${iso} (day ${day})`);
  return cell;
}

function buttonNamed(container: Element, name: string | RegExp) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find((el) => {
    const text = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
    return typeof name === "string" ? text === name : name.test(text);
  });
  assert.ok(button, `button ${String(name)} is present`);
  return button;
}

function labelledInput(form: Element, labelText: string) {
  const label = [...form.querySelectorAll("label")].find((el) =>
    el.textContent?.trim().startsWith(labelText),
  );
  assert.ok(label, `form has a ${labelText} field`);
  const input = label.querySelector("input");
  assert.ok(input, `${labelText} field has an input`);
  return input as HTMLInputElement;
}

/** A day in the shown month that is neither today nor the form's default. */
function anotherDayThisMonth(today: string) {
  const day = Number(today.slice(8));
  const other = day >= 20 ? day - 7 : day + 7;
  return `${today.slice(0, 8)}${String(other).padStart(2, "0")}`;
}

describe("Appointments calendar: a clicked day applies (X9a)", () => {
  it("with the New appointment form open, clicking a day sets the form's Date and keeps the form", async () => {
    const { root, container } = await renderPage();
    const today = centralTodayIso();
    await click(buttonNamed(container, /Add appointment/));
    let form = container.querySelector(".appointment-form");
    assert.ok(form, "the New appointment form opened");
    assert.equal(labelledInput(form, "Date").value, today);

    const picked = anotherDayThisMonth(today);
    await click(dayCell(container, picked));

    form = container.querySelector(".appointment-form");
    assert.ok(form, "clicking a calendar day keeps the in-progress form open");
    assert.equal(labelledInput(form, "Date").value, picked, "the clicked day is applied");
    assert.equal(
      dayCell(container, picked).getAttribute("aria-pressed"),
      "true",
      "the calendar marks the clicked day as selected",
    );
    await React.act(async () => root.unmount());
  });

  it("a day outside the From–To window lists that day's visits", async () => {
    const today = centralTodayIso();
    const farDay = addCalendarDays(today, 45);
    const { root, container } = await renderPage(async (api) => {
      const workspace = await api.loadWorkspace(
        (await api.signIn({
          agencyCode: "EVERGREEN-MO",
          username: "sarah.mitchell",
          password: "Evergreen!demo1",
        }))!,
      );
      const individual = workspace.individuals[0];
      await api.createAppointment({
        individualId: individual.id,
        startsOn: farDay,
        startTime: "13:15",
        endTime: "14:00",
        timezone: "America/Chicago",
        consultant: "Dr. Far Future Visit",
        specialty: "",
        reason: "",
        visitAddress: "",
      });
    });
    // Page forward until the far day's month is on screen.
    for (let i = 0; i < 3 && !container.querySelector('[role="grid"]')?.getAttribute("aria-label")?.startsWith(
      new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
        Date.parse(`${farDay.slice(0, 8)}01T00:00:00Z`),
      ),
    ); i += 1) {
      await click(buttonNamed(container, "Next month"));
    }
    const cell = dayCell(container, farDay);
    assert.match(cell.getAttribute("aria-label") ?? "", /, 1 appointment$/, "the day's count shows");
    await click(cell);
    assert.ok(
      container.textContent?.includes("Dr. Far Future Visit"),
      "the clicked day's visit is listed",
    );
    assert.ok(!container.textContent?.includes("No caseload appointments on this day."));
    await React.act(async () => root.unmount());
  });
});

describe("The From–To range and a picked day stay separate", () => {
  function dateFilter(container: Element, name: string) {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
    assert.ok(input, `${name} filter is present`);
    return input;
  }

  it("a cleared To date means no end date, not an empty list", async () => {
    const farDay = addCalendarDays(centralTodayIso(), 45);
    const { root, container } = await renderPage(async (api) => {
      const session = await api.signIn({
        agencyCode: "EVERGREEN-MO",
        username: "sarah.mitchell",
        password: "Evergreen!demo1",
      });
      const workspace = await api.loadWorkspace(session);
      await api.createAppointment({
        individualId: workspace.individuals[0].id,
        startsOn: farDay,
        startTime: "13:15",
        endTime: "14:00",
        timezone: "America/Chicago",
        consultant: "Dr. Open Ended",
        specialty: "",
        reason: "",
        visitAddress: "",
      });
    });
    assert.ok(!container.textContent?.includes("Dr. Open Ended"), "outside the default range");
    await type(dateFilter(container, "To date"), "");
    assert.ok(container.textContent?.includes("Dr. Open Ended"), "no end date lists later visits");
    const todayCell = dayCell(container, centralTodayIso());
    assert.ok(!todayCell.classList.contains("muted"), "days in an open-ended range are not greyed");
    await React.act(async () => root.unmount());
  });

  it("an empty picked day does not blame a From–To range that it ignores", async () => {
    const { root, container } = await renderPage();
    const today = centralTodayIso();
    await type(dateFilter(container, "To date"), addCalendarDays(today, 60));
    const empty = [...container.querySelectorAll<HTMLButtonElement>('[role="gridcell"]')].find(
      (cell) => cell.getAttribute("aria-label")?.endsWith(", 0 appointments"),
    );
    assert.ok(empty, "the month has a day with no visits");
    await click(empty);
    assert.ok(container.textContent?.includes("No caseload appointments on this day."));
    assert.ok(!container.textContent?.includes("No appointments match these filters."));
    await React.act(async () => root.unmount());
  });
});

describe("Appointment time fields accept a typed exact time (X9b)", () => {
  it("typing 2:45 PM or 14:45 sets the time; the spinner keys still step it; Save sends it", async () => {
    const { root, container, created } = await renderPage();
    await click(buttonNamed(container, /Add appointment/));
    const form = container.querySelector(".appointment-form")!;
    const start = labelledInput(form, "Start");
    const end = labelledInput(form, "End");

    assert.equal(start.getAttribute("role"), "spinbutton", "Start keeps spinbutton semantics");
    assert.notEqual(start.type, "time", "Start is a typeable field, not segment-only");

    await type(start, "2:45 PM");
    await blur(start);
    assert.equal(start.value, "2:45 PM");
    assert.equal(start.getAttribute("aria-valuetext"), "2:45 PM");

    await type(end, "14:45");
    await blur(end);
    assert.equal(end.value, "2:45 PM");

    // The spinner still works: ArrowUp/ArrowDown step one minute.
    await React.act(async () => end.focus());
    await key(end, "ArrowUp");
    await key(end, "ArrowUp");
    assert.equal(end.value, "2:47 PM");
    await key(end, "ArrowDown");
    assert.equal(end.value, "2:46 PM");
    await type(end, "3:30 pm");
    await blur(end);
    assert.equal(end.value, "3:30 PM");

    const individual = form.querySelector("select")!;
    await React.act(async () => {
      individual.value = individual.options[1].value;
      individual.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      await settle();
    });
    await type(labelledInput(form, "Consultant"), "Dr. Typed Time");
    await React.act(async () => {
      (form as HTMLFormElement).requestSubmit();
      await settle();
    });
    assert.equal(created.length, 1, "the appointment was saved");
    assert.equal(created[0].startTime, "14:45");
    assert.equal(created[0].endTime, "15:30");
    await React.act(async () => root.unmount());
  });

  it("leaving an unreadable time says so under the field, until it reads as a time", async () => {
    const { root, container } = await renderPage();
    await click(buttonNamed(container, /Add appointment/));
    const form = container.querySelector(".appointment-form")!;
    const start = labelledInput(form, "Start");
    await type(start, "2:4");
    assert.equal(form.querySelector(".field-error"), null, "no complaint in the middle of typing");
    await blur(start);
    const error = form.querySelector(".field-error");
    assert.match(error?.textContent ?? "", /time like 2:45 PM/);
    assert.ok(error?.querySelector("svg"), "the problem has an icon as well as words");
    assert.equal(start.getAttribute("aria-invalid"), "true");
    assert.equal(start.getAttribute("aria-describedby"), error?.id);
    await type(start, "2:45 PM");
    assert.equal(form.querySelector(".field-error"), null);
    assert.equal(start.getAttribute("aria-invalid"), null);
    await React.act(async () => root.unmount());
  });

  it("an unreadable time is refused by the form instead of saved", async () => {
    const { root, container, created } = await renderPage();
    await click(buttonNamed(container, /Add appointment/));
    const form = container.querySelector(".appointment-form") as HTMLFormElement;
    const start = labelledInput(form, "Start");
    await type(start, "quarter to three");
    assert.equal(start.checkValidity(), false);
    assert.match(start.validationMessage, /time like/i);
    await React.act(async () => {
      form.requestSubmit();
      await settle();
    });
    assert.equal(created.length, 0);
    await React.act(async () => root.unmount());
  });
});

describe("An open appointment form keeps what was typed", () => {
  async function addVisit(api: InstanceType<typeof LocalApi>, startsOn: string, consultant: string) {
    const session = await api.signIn({
      agencyCode: "EVERGREEN-MO",
      username: "sarah.mitchell",
      password: "Evergreen!demo1",
    });
    const workspace = await api.loadWorkspace(session);
    await api.createAppointment({
      individualId: workspace.individuals[0].id,
      startsOn,
      startTime: "13:15",
      endTime: "14:00",
      timezone: "America/Chicago",
      consultant,
      specialty: "",
      reason: "",
      visitAddress: "",
    });
  }

  it("T797: a visit ahead cannot be completed or signed yet, and says from when; today's can", async () => {
    const today = centralTodayIso();
    const { root, container } = await renderPage(async (api) => {
      await addVisit(api, today, "Dr. Today");
      await addVisit(api, addCalendarDays(today, 6), "Dr. Ahead");
    });
    const card = (consultant: string) =>
      [...container.querySelectorAll(".appointment-card")].find((el) => el.textContent?.includes(consultant))!;
    assert.equal(buttonNamed(card("Dr. Today"), "Upload consultation form").disabled, false);
    const upload = buttonNamed(card("Dr. Ahead"), "Upload consultation form");
    assert.equal(upload.disabled, true);
    const reason = document.getElementById(upload.getAttribute("aria-describedby") ?? "");
    assert.match(reason?.textContent ?? "", /It can be completed from that day/);
    await click(buttonNamed(card("Dr. Ahead"), "Fill in packet"));
    assert.equal(buttonNamed(card("Dr. Ahead"), "Sign and save to chart").disabled, true);
    assert.match(card("Dr. Ahead").textContent ?? "", /It can be completed from that day/);
    assert.equal(buttonNamed(card("Dr. Ahead"), "Save draft").disabled, false);
    await React.act(async () => root.unmount());
  });

  it("T797: the count line accounts for days marked outside the range", async () => {
    const today = centralTodayIso();
    const { root, container } = await renderPage();
    const marked = () =>
      [...container.querySelectorAll('[role="gridcell"].muted')]
        .reduce((sum, cell) => sum + Number(/, (\d+) appointment/.exec(cell.getAttribute("aria-label") ?? "")?.[1] ?? 0), 0);
    // A month before the range: everything marked there is outside it.
    await click(buttonNamed(container, "Previous month"));
    const line = container.querySelector(".appointments-calendar .stack-help")!;
    if (marked() === 0) assert.doesNotMatch(line.textContent!, /more marked/);
    else assert.match(line.textContent!, new RegExp(`\\b${marked()} more marked in `));
    // A one-day range today leaves next month's visits outside.
    const to = [...container.querySelectorAll<HTMLInputElement>('input[aria-label="To date"]')][0];
    await type(to, today);
    await click(buttonNamed(container, "Next month"));
    await click(buttonNamed(container, "Next month"));
    if (marked() > 0) assert.match(line.textContent!, new RegExp(`\\b${marked()} more marked in `));
    await React.act(async () => root.unmount());
  });

  it("T797: a visit already completed before its date says so", async () => {
    const day = addCalendarDays(centralTodayIso(), 6);
    const { root, container } = await renderPage(async (api) => {
      await addVisit(api, day, "Dr. Early");
      const row = (api as unknown as { store: { db: { appointments: { consultant: string; completedAt: string | null; completedByName: string }[] } } })
        .store.db.appointments.find((item) => item.consultant === "Dr. Early")!;
      row.completedAt = new Date().toISOString();
      row.completedByName = "Staff A";
    });
    const card = [...container.querySelectorAll(".appointment-card")].find((el) => el.textContent?.includes("Dr. Early"))!;
    assert.match(card.textContent ?? "", /Completed before the visit date\. Check the date/);
    // T845: its status chip does not say a plain, all-clear "Completed" either.
    const chip = card.querySelector(".kind-pill")!;
    assert.equal(chip.textContent?.trim(), "Completed early");
    assert.ok(chip.classList.contains("due_soon"));
    await React.act(async () => root.unmount());
  });

  async function openEdit(container: Element, consultant: string) {
    const card = [...container.querySelectorAll(".appointment-card")].find((el) =>
      el.textContent?.includes(consultant),
    );
    assert.ok(card, `${consultant} is listed`);
    await click(buttonNamed(card, "Edit"));
    const form = container.querySelector(".appointment-form");
    assert.ok(form, "the edit form opened");
    return form;
  }

  async function escape(form: Element) {
    await key(labelledInput(form, "Consultant"), "Escape");
  }

  /** The app shell's confirm host, so Escape's question can be answered. */
  async function withConfirmHost() {
    const { ConfirmDialogHost } = await import("../../components/ConfirmDialog");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await React.act(async () => {
      root.render(React.createElement(ConfirmDialogHost));
      await settle();
    });
    return root;
  }

  it("clicking another calendar day keeps an edit that is under way, on its own date", async () => {
    const today = centralTodayIso();
    const { root, container } = await renderPage((api) => addVisit(api, today, "Dr. Being Edited"));
    let form = await openEdit(container, "Dr. Being Edited");
    await type(labelledInput(form, "Reason"), "typed but not saved");

    const empty = [...container.querySelectorAll<HTMLButtonElement>('[role="gridcell"]')].find((cell) =>
      cell.getAttribute("aria-label")?.endsWith(", 0 appointments"),
    );
    assert.ok(empty, "the month has a day with no visits");
    await click(empty);

    form = container.querySelector(".appointment-form")!;
    assert.ok(form, "the edit form stays open");
    assert.equal(labelledInput(form, "Reason").value, "typed but not saved");
    assert.equal(labelledInput(form, "Date").value, today, "looking at another day does not move the visit");
    assert.ok(
      container.textContent?.includes("No caseload appointments on this day."),
      "the picked day is still described as empty",
    );

    await click(buttonNamed(form, "Cancel"));
    assert.ok(!container.textContent?.includes("Dr. Being Edited"), "once closed, only the picked day is listed");
    await React.act(async () => root.unmount());
  });

  it("Escape closes an untouched New appointment form and goes back to its button", async () => {
    const { root, container } = await renderPage();
    await click(buttonNamed(container, /Add appointment/));
    const form = container.querySelector(".appointment-form")!;
    assert.ok(form.contains(document.activeElement), "opening puts the cursor in the form");
    await escape(form);
    assert.equal(container.querySelector(".appointment-form"), null);
    assert.equal(document.activeElement, buttonNamed(container, /Add appointment/));
    await React.act(async () => root.unmount());
  });

  // "2:45" and "2:4" never reach the draft; they were still typed.
  for (const typed of ["2:45 PM", "2:45", "2:4"]) it(`Escape asks before dropping a typed ${typed}`, async () => {
    const host = await withConfirmHost();
    const { root, container } = await renderPage();
    await click(buttonNamed(container, /Add appointment/));
    const form = container.querySelector(".appointment-form")!;
    await type(labelledInput(form, "Start"), typed);
    await escape(form);
    const ask = () => document.querySelector('[role="alertdialog"]');
    assert.match(ask()?.textContent ?? "", /Close without saving\?/);
    await click(buttonNamed(ask()!, "Keep editing"));
    assert.equal(labelledInput(container.querySelector(".appointment-form")!, "Start").value, typed);
    await escape(form);
    await click(buttonNamed(ask()!, "Close without saving"));
    assert.equal(container.querySelector(".appointment-form"), null);
    await React.act(async () => root.unmount());
    await React.act(async () => host.unmount());
  });

  it("Escape or Cancel on an edit goes back to that visit's Edit button", async () => {
    const { root, container } = await renderPage((api) => addVisit(api, centralTodayIso(), "Dr. Keyboard"));
    for (const close of [escape, (form: Element) => click(buttonNamed(form, "Cancel"))]) {
      const form = await openEdit(container, "Dr. Keyboard");
      await close(form);
      assert.equal(container.querySelector(".appointment-form"), null);
      assert.equal(document.activeElement?.textContent?.trim(), "Edit");
      assert.ok(document.activeElement?.closest(".appointment-card")?.textContent?.includes("Dr. Keyboard"));
    }
    await React.act(async () => root.unmount());
  });
});
