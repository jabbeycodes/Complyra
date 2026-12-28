import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * Stacked tables have two triggers in layout.css: a container 640px or
 * narrower, and the mobile view at any width. They must stay separate rules
 * (PR #528 review): an engine that cannot evaluate one half of a combined
 * condition drops the whole block, and phones lose the stacked form.
 */
const css = readFileSync(new URL("./layout.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const MOBILE = ":where(.app-shell.mobile-context) ";

function widthBlock(): string {
  const open = css.search(/@container \(max-width: 640px\) \{\s*table\[data-stack\] \{/);
  assert.ok(open >= 0, "the 640px width rule stands on its own");
  const start = css.indexOf("{", open) + 1;
  let depth = 1;
  let end = start;
  for (; depth > 0; end += 1) {
    if (css[end] === "{") depth += 1;
    if (css[end] === "}") depth -= 1;
  }
  return css.slice(start, end - 1);
}

test("table stacking asks for no style query", () => {
  assert.doesNotMatch(css, /@container[^{]*style\(/);
});

test("the mobile view stacks tables with the same rules as the 640px width", () => {
  const start = css.indexOf(`${MOBILE}table[data-stack] {`);
  const end = css.lastIndexOf(MOBILE);
  assert.ok(start >= 0, "the mobile view has its own rule");
  const mobile = css.slice(start, css.indexOf("}", end) + 1);
  assert.equal(flat(mobile.replaceAll(MOBILE, "")), flat(widthBlock()));
});
