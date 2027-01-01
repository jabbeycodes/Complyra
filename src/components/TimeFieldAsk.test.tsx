import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { TimeField } from "./TimeField";

/**
 * #395 follow-up: a time typed without AM or PM ("2:45") is asked about, not
 * guessed. Until it is answered the form cannot be saved and the time it
 * already held is left alone.
 */
describe("TimeField asks AM or PM", () => {
  let dom: JSDOM;
  let createRoot: typeof import("react-dom/client").createRoot;
  let changes: string[];
  let submits: number;

  before(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Element", "Node", "Event"]) {
      const value = name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name];
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { value: true, configurable: true, writable: true });
    ({ createRoot } = await import("react-dom/client"));
  });
  after(() => dom.window.close());
  beforeEach(() => {
    changes = [];
    submits = 0;
    document.body.innerHTML = "";
  });

  function Harness({ initial }: { initial: string }) {
    const [value, setValue] = React.useState(initial);
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submits += 1;
        }}
      >
        <label>
          Start
          <TimeField
            ariaLabel="Start time"
            required
            value={value}
            onChange={(next) => {
              changes.push(next);
              setValue(next);
            }}
          />
        </label>
        <button type="submit">Save</button>
      </form>
    );
  }

  const input = () => document.querySelector("input")!;
  const question = () => document.querySelector('[role="group"]');
  const button = (name: string) =>
    [...document.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === name);
  const act = (work: () => void) => React.act(async () => work());

  async function open(initial = "09:00") {
    const container = document.body.appendChild(document.createElement("div"));
    await act(() => createRoot(container).render(<Harness initial={initial} />));
  }
  async function type(text: string) {
    await act(() => {
      input().focus();
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input(), text);
      input().dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  }
  const leave = () => act(() => input().blur());
  const press = (name: string) => act(() => button(name)!.click());

  it("keeps the old time and asks once the field is left", async () => {
    await open();
    await type("2:45");
    assert.equal(question(), null, "not in the middle of typing");
    await leave();
    assert.equal(question()!.textContent, "2:45 AM2:45 PM");
    assert.equal(input().value, "2:45", "what was typed stays");
    assert.deepEqual(changes, [], "nothing was guessed");
    assert.equal(input().getAttribute("aria-invalid"), "true");
    const said = document.getElementById(input().getAttribute("aria-describedby")!);
    assert.equal(said!.textContent, "Is 2:45 AM or PM?");
    assert.ok(said!.querySelector("svg"), "an icon with the words");
  });

  it("does not carry AM or PM over from the time it replaces", async () => {
    await open("10:30");
    await type("2:00");
    await leave();
    assert.ok(question());
    assert.deepEqual(changes, []);
  });

  it("saves the one that is pressed and puts focus back in the field", async () => {
    await open();
    await type("2:45");
    await leave();
    await press("2:45 PM");
    assert.deepEqual(changes, ["14:45"]);
    assert.equal(input().value, "2:45 PM");
    assert.equal(question(), null);
    assert.equal(document.activeElement, input());
    await press("Save");
    assert.equal(submits, 1);
  });

  it("takes AM when AM is pressed", async () => {
    await open();
    await type("12:00");
    await leave();
    await press("12:00 AM");
    assert.deepEqual(changes, ["00:00"]);
  });

  it("takes the answer when it matches the time already there", async () => {
    await open("14:45");
    await type("2:45");
    await leave();
    await press("2:45 PM");
    assert.equal(input().value, "2:45 PM");
    assert.equal(question(), null);
  });

  it("blocks a save and asks", async () => {
    await open();
    await type("2:45");
    await press("Save");
    assert.equal(submits, 0);
    assert.ok(question());
  });

  it("asks instead of stepping from a time it cannot place", async () => {
    await open();
    await type("2:45");
    await press("One minute later");
    assert.deepEqual(changes, []);
    assert.equal(input().value, "2:45");
    assert.ok(question());
  });

  it("does not ask about a clear time", async () => {
    await open();
    for (const [text, value] of [["14:45", "14:45"], ["3:15 pm", "15:15"]]) {
      await type(text);
      await leave();
      assert.equal(question(), null, text);
      assert.equal(changes.at(-1), value);
    }
  });
});
