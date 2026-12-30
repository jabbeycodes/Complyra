/**
 * T799: a supply forecast is loading or it is there, never both. The card
 * used to draw each medication as soon as the list was read and leave
 * "Loading on-hand count…" inside every row until the dose records followed.
 * Test people are generic.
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
  staff: [], sites: [{ id: "h1", name: "Test House" }, { id: "h2", name: "Other House" }],
  individuals: [{ id: "p1", name: "Test Person", site: "Test House" }], planStacks: [], plans: [], requirements: [],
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

/** A read answered by hand. */
function held<T>() {
  const waiting: { resolve: (value: T) => void; reject: (error: Error) => void }[] = [];
  return { read: () => new Promise<T>((resolve, reject) => waiting.push({ resolve, reject })), waiting };
}

test("the forecast appears whole: no medication row waits on its own count", async () => {
  const { default: MedInventoryCard } = await import("./MedInventoryCard");
  const marks = held<unknown[]>();
  const view = await renderWithData(<MedInventoryCard individualId="p1" personName="Test Person" />, {
    api: apiWith({ getMedInventory: async () => [inventory], getMedDoseMarksInRange: marks.read }), session, workspace,
  });
  const text = () => view.container.textContent ?? "";
  assert.equal(marks.waiting.length, 1);
  assert.match(text(), /Loading forecast…/);
  assert.doesNotMatch(text(), /Samplomine|Loading on-hand count/);
  marks.waiting[0].resolve([]);
  await settle();
  assert.match(text(), /Samplomine/);
  assert.match(text(), /30 pills/);
  assert.doesNotMatch(text(), /Loading/);
  await view.cleanup();
});

test("the supply page says it is checking the home until the summary is in", async () => {
  const { default: MedInventoryPage } = await import("./MedInventoryPage");
  const summary = held<unknown>();
  const view = await renderWithData(<MedInventoryPage />, {
    api: apiWith({ getMedInventory: async () => [], getMedicationSupplyStatus: summary.read }), session, workspace,
  });
  const text = () => view.container.textContent ?? "";
  assert.match(text(), /Checking supply for Test House…/);
  summary.waiting[0].resolve({ needsCount: [], alerts: [], summary: "Every medication is stocked." });
  await settle();
  assert.match(text(), /Every medication is stocked\./);
  assert.doesNotMatch(text(), /Checking supply/);
  await view.cleanup();
});
