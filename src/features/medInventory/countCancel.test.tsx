/**
 * T833: the supply count form had a Record button and no way to back out.
 * Cancel drops what was typed and writes nothing; opened again, the form
 * shows the figure on file. Test people are generic.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { JSDOM } from "jsdom";
import { apiWith, installDom, renderWithData, settle } from "../dashboards/dashboardTestHarness";
import { projectMedInventory } from "../../data/medInventory";
import { todayIso, type Medication, type MedicationDelivery } from "../../data/chart";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

let dom: JSDOM;
before(() => { dom = installDom(); });
after(() => dom.window.close());

const session = {
  userId: "u1", agencyId: "a1", fullName: "Test Manager", roleKey: "house_manager", agencyStatus: "active", permissions: {},
} as unknown as SessionUser;
const workspace = {
  staff: [], sites: [{ id: "h1", name: "Test House" }], individuals: [{ id: "p1", name: "Test Person", site: "Test House" }],
  planStacks: [], plans: [], requirements: [],
} as unknown as WorkspaceView;

const today = todayIso();
const med: Medication = {
  id: "m1", agencyId: "a1", individualId: "p1", name: "Samplomine", strength: "10 mg tablet", kind: "scheduled",
  controlled: false, pillsPerDay: 1, remainingPills: 30, lastDeliveryOn: today, lastCountdownOn: today,
};
const delivery: MedicationDelivery = {
  id: "d1", medicationId: "m1", countedOn: today, countedAt: `${today}T15:00:00.000Z`, remainingPills: 30,
  pillsPerDay: 1, recordedBy: "u1", recordedByName: "Test Manager",
};
const inventory = {
  ...projectMedInventory({ med, inventory: null, deliveries: [delivery], prnDoses: [], doseExceptions: [], today }),
  doseTimes: ["08:00"],
};

const button = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const act = async (run: () => void) => {
  const React = await import("react");
  await React.act(async () => run());
};
const click = (el: HTMLElement | undefined) => {
  assert.ok(el, "the button is there");
  return act(() => { el.focus(); el.click(); });
};
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
const pills = (root: HTMLElement) => root.querySelector('input[type="number"]') as HTMLInputElement;

async function forecast(save: () => Promise<unknown> = async () => undefined) {
  const { default: MedInventoryCard } = await import("./MedInventoryCard");
  const writes: string[] = [];
  const write = (name: string) => async () => { writes.push(name); await save(); };
  const view = await renderWithData(<MedInventoryCard individualId="p1" personName="Test Person" />, {
    api: apiWith({
      getMedInventory: async () => [inventory],
      getMedDoseMarksInRange: async () => [],
      recordMedDelivery: write("recordMedDelivery"),
      markMedCountUnknown: write("markMedCountUnknown"),
      adjustMedInventory: write("adjustMedInventory"),
    }),
    session, workspace,
  });
  await click(button(view.container, "Record count or delivery"));
  return { ...view, writes };
}

test("Supply forecast: Cancel closes the count, drops what was typed and writes nothing", async () => {
  const { container, writes, cleanup } = await forecast();
  await type(pills(container), "12");
  await click(button(container, "Cancel"));
  assert.equal(pills(container), null, "the form is closed");
  assert.equal(document.activeElement, button(container, "Record count or delivery"), "focus is back on the button that opened it");
  await click(button(container, "Record count or delivery"));
  assert.equal(pills(container).value, "30", "the figure on file, not the one typed");
  assert.deepEqual(writes, []);
  await cleanup();
});

test("Count is unknown: Cancel goes back to the count, drops the reason and writes nothing", async () => {
  const { container, writes, cleanup } = await forecast();
  const reason = () => container.querySelector('form[aria-label="Mark count unknown"] input') as HTMLInputElement;
  const cancel = () => button(container.querySelector('form[aria-label="Mark count unknown"]')!, "Cancel");
  await click(button(container, "Count is unknown"));
  await type(reason(), "Typed by mistake");
  await click(cancel());
  assert.equal(reason(), null);
  assert.ok(pills(container), "the count form is still open");
  assert.equal(document.activeElement, button(container, "Count is unknown"));
  await click(button(container, "Count is unknown"));
  assert.equal(reason().value, "");
  assert.deepEqual(writes, []);
  await cleanup();
});

test("Cancel is off while a count is being saved: that count is already on its way", async () => {
  let finish = () => {};
  const { container, writes, cleanup } = await forecast(() => new Promise<void>((done) => { finish = done; }));
  await click(button(container, "Record delivery count"));
  assert.deepEqual(writes, ["recordMedDelivery"]);
  assert.equal(button(container, "Cancel")!.disabled, true);
  await act(() => finish());
  await settle();
  assert.equal(pills(container), null, "saved and closed");
  await cleanup();
});

test("the chart's always-open count form: Cancel changes puts back the figures on file", async () => {
  const { DeliveryForm } = await import("./DeliveryForm");
  const saved: unknown[] = [];
  const { container, cleanup } = await renderWithData(
    <DeliveryForm defaultRemaining={30} defaultPerDay={2} scheduled expectedPills={30} onSave={(...args) => void saved.push(args)} />,
    { api: apiWith({}), session, workspace },
  );
  const cancel = () => button(container, "Cancel changes")!;
  const fields = () => [...container.querySelectorAll("input")].map((input) => input.value);
  assert.ok(cancel(), "Cancel is beside Record");
  assert.equal(cancel().disabled, true, "nothing to cancel yet");
  await type(pills(container), "12");
  await type(container.querySelectorAll("input")[1], "Spilled");
  await type(container.querySelectorAll("input")[2], "4");
  assert.deepEqual(fields(), ["12", "Spilled", "4"]);
  await click(cancel());
  assert.deepEqual(fields(), ["30", "2"]);
  assert.equal(cancel().disabled, true);
  await type(pills(container), "12");
  assert.deepEqual(fields(), ["12", "", "2"], "the old reason is gone too");
  assert.deepEqual(saved, []);
  await cleanup();
});
