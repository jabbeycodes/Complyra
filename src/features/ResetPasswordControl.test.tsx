import { it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../data/DataProvider";
import ResetPasswordControl from "./ResetPasswordControl";

function renderReset(roleKey: string, targetRole: string) {
  const context = { session: { userId: "actor", roleKey, permissions: { "members.reset_password": true } } };
  return renderToStaticMarkup(
    <DataContext.Provider value={context as unknown as DataContextValue}>
      <ResetPasswordControl userId="target" name="Staff user" roleKey={targetRole} onReset={() => {}} />
    </DataContext.Provider>,
  );
}

it("only Admin and HR see the reset control, even if a PM has the old permission", () => {
  assert.equal(renderReset("program_manager", "dsp"), "");
  assert.equal(renderReset("program_manager", "administrator"), "");
  assert.doesNotMatch(renderReset("hr", "administrator"), />Reset password</);
  assert.match(renderReset("hr", "dsp"), />Reset password</);
  assert.match(renderReset("administrator", "dsp"), />Reset password</);
});
