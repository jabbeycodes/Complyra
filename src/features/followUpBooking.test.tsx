/**
 * X6: staff close a follow-up only by booking it. From the chart's
 * Follow-ups card, Book follow-up opens New appointment with the visit's
 * consultant and the follow-up date, linked to the consultation form; Link
 * visit links a visit already on the calendar. Each save goes through the
 * real local store, so the test checks the stored link, not just the form.
 * Test people are generic.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { click, installDom, settle } from "./dashboards/dashboardTestHarness";
import { LocalApi, MemoryStore } from "../data/localApi";
import { DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME, createEvergreenSeed } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import { addDaysIso, centralTodayIso as todayIso } from "../data/menuRecords";
import type { AppointmentDraft } from "../data/appointments";

let dom: JSDOM;
before(() => {
  dom = installDom();
  const win = dom.window as unknown as { HTMLElement: { prototype: Record<string, unknown> } };
  win.HTMLElement.prototype.showPopover = function () {};
  win.HTMLElement.prototype.hidePopover = function () {};
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: class { observe() {} unobserve() {} disconnect() {} },
  });
});
after(() => dom.window.close());

const button = (root: Element, name: RegExp) =>
  [...root.querySelectorAll("button")].find((el) => name.test(el.textContent?.trim() ?? ""));

async function chart() {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_NURSE_USERNAME, password: DEMO_PASSWORD });
  const person = (await api.loadWorkspace((await api.getSession())!)).individuals[0];
  const visitDraft = {
    startsOn: todayIso(), startTime: "07:00", endTime: "07:30",
    timezone: "America/Chicago", consultant: "Neurology clinic", specialty: "Neurology",
  };
  const { id: visitId } = await api.createAppointment({ individualId: person.id, ...visitDraft });
  const followUpOn = addDaysIso(todayIso(), 90);
  const form = await api.saveConsultationForm({
    appointmentId: visitId, status: "signed",
    reasonForVisit: "Seizure check", findings: "Stable.", ordersAndChanges: "", medicationChanges: "", comments: "",
    followUpRequired: true, followUpDate: followUpOn, followUpDetails: "Recheck levels.",
    providerName: "The neurologist", providerSignature: "data:image/png;base64,iVBORw0KGgo=", signedOn: todayIso(),
  });
  // A routine visit with the same clinic, booked after the form, for sooner.
  const { id: routineId } = await api.createAppointment({
    individualId: person.id, ...visitDraft, startsOn: addDaysIso(todayIso(), 30),
  });

  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { default: HealthCard } = await import("./HealthCard");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async () => {
    const [appointments, followUps] = await Promise.all([
      api.listAppointments(person.id),
      api.listAppointmentFollowUps(person.id, { includeBooked: true }),
    ]);
    await React.act(async () => {
      root.render(
        React.createElement(HealthCard, {
          individualName: "Individual A",
          defaultVisitAddress: "",
          appointments,
          followUps,
          profile: { allergies: [], allergiesStamp: null } as never,
          canManage: true,
          canComplete: true,
          overlapsFor: () => ({ samePerson: [], sameHome: [] }),
          onCreate: async (draft: AppointmentDraft) => {
            await api.createAppointment({ individualId: person.id, ...draft });
            return true;
          },
          onUpdate: async (id: string, draft: AppointmentDraft) => {
            await api.updateAppointment(id, draft);
            return true;
          },
          onDelete: async () => {},
          // Nothing here makes a packet. Never returning fits any result type
          // onGenerate has, and a call would fail the test instead of passing quietly.
          onGenerate: async (): Promise<never> => {
            throw new Error("This test does not make a packet");
          },
          onComplete: async () => {},
          onOpenConsultation: async () => {},
          onSaveAllergies: async () => true,
        }),
      );
    });
    await settle(2);
  };
  await render();
  const isOpen = async () => (await api.listAppointmentFollowUps(person.id)).some((row) => row.id === form.id);
  return {
    api, person, form, followUpOn, routineId, container, isOpen, render,
    cleanup: async () => {
      await React.act(async () => root.unmount());
      container.remove();
    },
  };
}

test("Book follow-up opens New appointment prefilled and linked; saving it closes the follow-up", async () => {
  const view = await chart();
  const card = view.container.querySelector(".follow-up-card")!;
  assert.match(card.textContent ?? "", /Neurology clinic/);
  assert.equal(await view.isOpen(), true, "the routine visit alone leaves it open");

  await click(button(card, /Book follow-up/));
  const form = view.container.querySelector("form.appointment-form") as HTMLFormElement;
  assert.ok(form, "New appointment opened on the Appointments tab");
  assert.match(form.textContent ?? "", /Book follow-up/);
  assert.match(form.textContent ?? "", /Follow-up for the Neurology clinic visit/);
  assert.equal((form.querySelector('input[type="date"]') as HTMLInputElement).value, view.followUpOn);
  assert.equal(
    (form.querySelector('input[placeholder="Name of the clinician"]') as HTMLInputElement).value,
    "Neurology clinic",
  );

  await click(button(form, /Save appointment/));
  await view.render();
  assert.equal(await view.isOpen(), false, "the booking closes the follow-up");
  const booking = (await view.api.listAppointments(view.person.id)).find(
    (row) => row.followUpForFormId === view.form.id,
  );
  assert.ok(booking, "the saved appointment carries the link");
  assert.equal(booking.startsOn, view.followUpOn);
  assert.notEqual(booking.id, view.routineId);
  // The booking says which follow-up it is for.
  const card2 = [...view.container.querySelectorAll(".appointment-card")].find((el) =>
    el.textContent?.includes("Follow-up for the Neurology clinic visit"),
  );
  assert.ok(card2, "the appointment names the follow-up it books");

  // Removing it reopens the follow-up on the card.
  await view.api.deleteAppointment(booking.id);
  assert.equal(await view.isOpen(), true);
  await view.cleanup();
});

test("Link visit links an appointment already on the calendar", async () => {
  const view = await chart();
  const card = view.container.querySelector(".follow-up-card");
  assert.ok(card, view.container.innerHTML.slice(0, 400));
  const select = card.querySelector("select") as HTMLSelectElement;
  assert.ok(select, "the routine visit is offered");
  assert.equal(select.options.length, 2);
  assert.equal((button(card, /Link visit/) as HTMLButtonElement).disabled, true, "nothing linked until staff choose");

  const React = await import("react");
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")!.set!.call(select, view.routineId);
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await click(button(card, /Link visit/));
  await view.render();
  assert.equal(await view.isOpen(), false, "linking the visit closes the follow-up");
  const routine = (await view.api.listAppointments(view.person.id)).find((row) => row.id === view.routineId)!;
  assert.equal(routine.followUpForFormId, view.form.id);
  assert.match(
    view.container.querySelector(".follow-up-card")?.textContent ?? "",
    /No follow-ups waiting to be booked/,
  );
  await view.cleanup();
});

const bookingForm = (root: Element) => root.querySelector("form.appointment-form") as HTMLFormElement;
const consultantOf = (form: Element) =>
  (form.querySelector('input[placeholder="Name of the clinician"]') as HTMLInputElement).value;

test("New appointment pressed over an open follow-up booking starts a blank, unlinked visit", async () => {
  const view = await chart();
  await click(button(view.container.querySelector(".follow-up-card")!, /Book follow-up/));
  assert.equal(consultantOf(bookingForm(view.container)), "Neurology clinic");

  await click(button(view.container, /^New appointment$/));
  const form = bookingForm(view.container);
  assert.match(form.querySelector("strong")!.textContent ?? "", /New appointment/);
  assert.equal(consultantOf(form), "", "nothing carried over from the follow-up");
  assert.doesNotMatch(form.textContent ?? "", /Follow-up for the/, "an ordinary visit must not close the follow-up");
  await view.cleanup();
});

test("Booking a second follow-up after leaving the first opens the second one's booking", async () => {
  const view = await chart();
  const { id: visitId } = await view.api.createAppointment({
    individualId: view.person.id, startsOn: todayIso(), startTime: "05:00", endTime: "05:30",
    timezone: "America/Chicago", consultant: "Dental office", specialty: "Dental",
  });
  const dental = await view.api.saveConsultationForm({
    appointmentId: visitId, status: "signed",
    reasonForVisit: "Cleaning", findings: "Fine.", ordersAndChanges: "", medicationChanges: "", comments: "",
    followUpRequired: true, followUpDate: addDaysIso(todayIso(), 100), followUpDetails: "",
    providerName: "The dentist", providerSignature: "data:image/png;base64,iVBORw0KGgo=", signedOn: todayIso(),
  });
  await view.render();
  const book = (consultant: string) =>
    view.container.querySelector(`button[aria-label="Book follow-up with ${consultant}"]`) as HTMLButtonElement;
  await click(book("Neurology clinic"));
  await click([...view.container.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.trim() === "Overview") as HTMLElement);
  await click(book("Dental office"));
  const form = bookingForm(view.container);
  assert.equal(consultantOf(form), "Dental office");
  await click(button(form, /Save appointment/));
  const open = (await view.api.listAppointmentFollowUps(view.person.id)).map((row) => row.id);
  assert.equal(open.includes(dental.id), false, "the dental follow-up is booked");
  assert.equal(open.includes(view.form.id), true, "the neurology follow-up is still open");
  await view.cleanup();
});

test("Not a follow-up drops the link, and the heading no longer says it books one", async () => {
  const view = await chart();
  await click(button(view.container.querySelector(".follow-up-card")!, /Book follow-up/));
  await click(button(bookingForm(view.container), /Not a follow-up/));
  const form = bookingForm(view.container);
  assert.match(form.querySelector("strong")!.textContent ?? "", /New appointment/);
  await click(button(form, /Save appointment/));
  assert.equal(await view.isOpen(), true, "an ordinary visit leaves the follow-up open");
  await view.cleanup();
});
