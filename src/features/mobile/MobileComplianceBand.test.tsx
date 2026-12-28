/**
 * Static-markup regression tests for the mobile band's house card
 * (MobileComplianceBandHouse). The reviewer caught PR #179 rendering a
 * score for an untracked house: metrics([]) yields score 100 / 0 of 0,
 * and the card claimed "100% current, 0 of 0 complete" — visibly and in
 * its aria-label — next to the "No requirements are tracked" message.
 * An untracked house must never present as compliant (the founder's
 * honest-empty-state rule), so the no-donut branch now renders only the
 * empty state, here and in the label.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Requirement } from "../../domain";
import { houseComplianceRows } from "../overview/houseCompliance";
import { CONSENT_ITEM_CATEGORY } from "../overview/consentCompliance";
import { MobileComplianceBandHouse, MobileComplianceBandHouses } from "./MobileComplianceBand";

function req(id: string, site: string, status: Requirement["status"]): Requirement {
  return {
    id,
    title: id,
    category: "Required forms",
    person: "—",
    site,
    owner: "—",
    role: "—",
    due: "2026-09-12",
    status,
    source: "test",
    page: 1,
    frequency: "Once",
    evidence: "",
  };
}

const noop = () => {};

function rowFor(site: { id: string; name: string }, items: Requirement[]) {
  return houseComplianceRows([site], items, "All sites")[0];
}

test("house card: untracked house renders only the empty state — no score anywhere", () => {
  const row = rowFor({ id: "site-maple", name: "Maple House" }, []);
  // The raw row really does carry the misleading figures; the card
  // must not surface them.
  assert.equal(row.score, 100);
  assert.equal(row.total, 0);
  const html = renderToStaticMarkup(
    <MobileComplianceBandHouse row={row} onOpen={noop} />,
  );
  assert.match(html, /No requirements are tracked for this house yet\./);
  assert.match(
    html,
    /aria-label="Maple House: no requirements tracked yet\. Open the house page"/,
  );
  assert.ok(!html.includes("100%"), "no 100% score claim");
  assert.ok(!html.includes("% current"), "no percent-current line");
  assert.ok(!html.includes("0 of 0"), "no 0-of-0 completion claim");
  assert.ok(!html.includes("complete"), "no completion text at all");
  assert.ok(!html.includes("attention"), "no attention text");
  assert.ok(!html.includes("Nothing overdue"), "no overdue text");
});

test("house card: tracked house still renders its score, counts, and label", () => {
  const row = rowFor({ id: "site-willow", name: "Willow House" }, [
    req("w1", "Willow House", "Compliant"),
    req("w2", "Willow House", "Compliant"),
    req("w3", "Willow House", "Overdue"),
  ]);
  const html = renderToStaticMarkup(
    <MobileComplianceBandHouse row={row} onOpen={noop} />,
  );
  assert.match(html, /<strong>67%<\/strong> current/);
  assert.match(html, /2 of 3 requirements complete/);
  assert.match(html, /1 needs attention/);
  assert.match(
    html,
    /aria-label="Willow House: 67% current, 2 of 3 requirements complete\. Open the house page"/,
  );
  // Requirements-only pool: the mini donut keeps the original prefix.
  assert.match(html, /aria-label="Requirement status mix\./);
  assert.ok(!html.includes("consents status mix"));
});

test("house card: combined requirement-and-consent pool names both in the mini donut's aria prefix", () => {
  const consent: Requirement = {
    ...req("c1", "Willow House", "Expired"),
    category: CONSENT_ITEM_CATEGORY,
  };
  const row = houseComplianceRows(
    [{ id: "site-willow", name: "Willow House" }],
    [req("w1", "Willow House", "Compliant")],
    "All sites",
    { kind: "ready", items: [consent] },
  )[0];
  // The row's pool really is combined: 1 requirement + 1 consent.
  assert.equal(row.total, 2);
  assert.equal(row.consentTotal, 1);
  const html = renderToStaticMarkup(
    <MobileComplianceBandHouse row={row} onOpen={noop} />,
  );
  assert.match(html, /aria-label="Requirements and consents status mix\./);
});

const rows = (names: string[]) =>
  names.map((name) => rowFor({ id: `site-${name}`, name }, [req(`${name}-1`, name, "Compliant")]));

test("T649: up to four houses all show, with nothing to expand", () => {
  const three = renderToStaticMarkup(
    <MobileComplianceBandHouses houses={rows(["Cedar", "Maple", "Willow"])} onOpen={noop} />,
  );
  for (const name of ["Cedar", "Maple", "Willow"]) assert.ok(three.includes(`>${name}<`), name);
  assert.ok(!three.includes("Show all"));
  const four = renderToStaticMarkup(
    <MobileComplianceBandHouses houses={rows(["A1", "B2", "C3", "D4"])} onOpen={noop} />,
  );
  for (const name of ["A1", "B2", "C3", "D4"]) assert.ok(four.includes(`>${name}<`), name);
  assert.ok(!four.includes("Show all"));
});

test("T649: houses five and six are hidden, revealed by Show all, and hidden again", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const globals: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const saved = Object.keys(globals).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  try {
    const { createRoot } = await import("react-dom/client");
    const container = dom.window.document.body.appendChild(dom.window.document.createElement("div"));
    const root = createRoot(container);
    const opened: string[] = [];
    await React.act(async () => {
      root.render(
        <MobileComplianceBandHouses
          houses={rows(["A1", "B2", "C3", "D4", "E5", "F6"])}
          onOpen={(id) => opened.push(id)}
        />,
      );
    });
    const cards = () => [...container.querySelectorAll<HTMLElement>(".msh-band-house")];
    const names = () => cards().map((card) => /^(\w+):/.exec(card.getAttribute("aria-label") ?? "")?.[1]);
    const toggle = () => container.querySelector<HTMLElement>(".msh-band-more")!;
    const press = (el: HTMLElement) => React.act(async () => el.click());

    assert.deepEqual(names(), ["A1", "B2", "C3", "D4"]);
    assert.equal(toggle().textContent, "Show all 6 houses");
    assert.equal(toggle().getAttribute("aria-expanded"), "false");

    await press(toggle());
    assert.deepEqual(names(), ["A1", "B2", "C3", "D4", "E5", "F6"]);
    assert.equal(toggle().textContent, "Show fewer houses");
    assert.equal(toggle().getAttribute("aria-expanded"), "true");
    await press(cards()[5]);
    assert.deepEqual(opened, ["site-F6"], "a revealed house opens itself");

    await press(toggle());
    assert.deepEqual(names(), ["A1", "B2", "C3", "D4"]);
    await React.act(async () => root.unmount());
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete (globalThis as Record<string, unknown>)[name];
    }
    dom.window.close();
  }
});
