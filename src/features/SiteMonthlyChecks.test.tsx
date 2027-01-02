import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { EquipmentSummary } from "./SiteMonthlyChecks";

test("a home with no adaptive equipment says so instead of leaving the section out (#79)", () => {
  const html = renderToStaticMarkup(<EquipmentSummary rows={[]} />);
  assert.match(html, /Adaptive equipment this month/);
  assert.match(html, /No adaptive equipment on file\./);
});

test("equipment on file is counted per Individual", () => {
  const html = renderToStaticMarkup(
    <EquipmentSummary rows={[{ id: "ind-1", name: "Person One", checked: 1, total: 2 }]} />,
  );
  assert.match(html, /Person One: 1\/2 checked/);
  assert.doesNotMatch(html, /No adaptive equipment/);
});
