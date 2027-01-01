import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultPermissions, type RoleKey } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import AgencySettings from "./AgencySettings";
import type { SettingsSectionId } from "./settingsSections";

/** Settings for one role; each section's body records that it was mounted, which is when it would load its data. */
function open(roleKey: RoleKey, phone = false) {
  const mounted: string[] = [];
  const Body = ({ id }: { id: string }) => {
    mounted.push(id);
    return <p>{`body of ${id}`}</p>;
  };
  const ids: SettingsSectionId[] = ["organization", "session", "access", "compliance", "rules", "hr", "signatures", "homes", "personal"];
  const session = { roleKey, agencyName: "Test Agency", permissions: defaultPermissions(roleKey) } as unknown as SessionUser;
  const html = renderToStaticMarkup(
    <AgencySettings session={session} phone={phone} content={Object.fromEntries(ids.map((id) => [id, <Body key={id} id={id} />]))} />,
  );
  return { html, mounted };
}

for (const phone of [false, true]) {
  test(`T814: a DSP's Settings mounts no agency section, so none loads its data (${phone ? "phone" : "desktop"})`, () => {
    const { html, mounted } = open("dsp", phone);
    assert.deepEqual(mounted, ["personal"], "their own account is open, and nothing else is there");
    assert.doesNotMatch(html, /Organization and branding|Session security|Compliance and documentation|Signatures|Homes/);
    assert.match(html, /An administrator manages your agency(’|&#x27;)s settings/);
    assert.doesNotMatch(html, /settings-jump/, "one section needs no index");
  });
}

test("an administrator still gets the agency's settings, without the DSP's note", () => {
  const { html, mounted } = open("administrator");
  assert.ok(mounted.includes("organization") && mounted.includes("homes") && mounted.includes("personal"));
  assert.doesNotMatch(html, /An administrator manages your agency/);
  assert.match(html, /settings-jump/);
});
