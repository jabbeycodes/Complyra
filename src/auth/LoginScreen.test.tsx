import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../data/DataProvider";
import { DEMO_PASSWORD } from "../data/types";
import LoginScreen from "./LoginScreen";

const g = globalThis as { Capacitor?: unknown; window?: unknown };
afterEach(() => {
  delete g.Capacitor;
  delete g.window;
});

function render() {
  const context = { api: {}, session: null, error: null, signIn: async () => {} };
  return renderToStaticMarkup(
    <DataContext.Provider value={context as unknown as DataContextValue}>
      <LoginScreen />
    </DataContext.Provider>,
  );
}

test("the website sign-in shows the fictional demo login", () => {
  g.window = { location: { origin: "https://example.test" } };
  assert.ok(render().includes(DEMO_PASSWORD));
});

test("the store app sign-in never prints the shared demo password", () => {
  g.Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios" };
  const html = render();
  assert.match(html, /Sign in/);
  assert.ok(!html.includes(DEMO_PASSWORD));
  assert.doesNotMatch(html, /Demo access/);
});
