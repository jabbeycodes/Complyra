import assert from "node:assert/strict";
import { test } from "node:test";
import { assembleThreadView, siteGroupMemberIds } from "./messaging";
import { plainErrorMessage } from "./plainErrors";

/**
 * D67 — the TS mirror of private.site_group_member (20261217220000): a
 * site's staff group holds exactly the people whose HOME house is the site
 * or who hold a current HOUSE-LEVEL assignment to it, among current,
 * messaging-capable agency members.
 */

const SITE = { id: "site-maple", agencyId: "agency-a" };
const TODAY = "2026-12-17";

function members(
  rows: Array<[userId: string, siteId: string | null, expiresOn?: string | null, agencyId?: string]>,
) {
  return rows.map(([userId, siteId, expiresOn = null, agencyId = "agency-a"]) => ({
    userId, siteId, expiresOn, agencyId,
  }));
}

function assignment(
  userId: string,
  siteId: string,
  startsOn: string,
  endsOn: string | null = null,
  individualId: string | null = null,
) {
  return { agencyId: "agency-a", userId, siteId, startsOn, endsOn, individualId };
}

const everyoneEligible = () => true;

test("home-house staff are the group; others are not", () => {
  const ids = siteGroupMemberIds({
    site: SITE,
    memberships: members([["dsp-1", "site-maple"], ["hm-1", "site-maple"], ["dsp-2", "site-oak"], ["pm-1", null]]),
    assignments: [],
    today: TODAY,
    isEligible: everyoneEligible,
  });
  assert.deepEqual(ids, ["dsp-1", "hm-1"]);
});

test("a house assignment joins on its start day and through its last day", () => {
  const base = { site: SITE, memberships: members([["dsp-2", "site-oak"]]), today: TODAY, isEligible: everyoneEligible };
  assert.deepEqual(siteGroupMemberIds({ ...base, assignments: [assignment("dsp-2", "site-maple", TODAY)] }), ["dsp-2"]);
  assert.deepEqual(siteGroupMemberIds({ ...base, assignments: [assignment("dsp-2", "site-maple", "2026-12-01", TODAY)] }), ["dsp-2"],
    "ending today keeps them through today");
  assert.deepEqual(siteGroupMemberIds({ ...base, assignments: [assignment("dsp-2", "site-maple", "2026-12-01", "2026-12-16")] }), [],
    "an ended assignment leaves");
  assert.deepEqual(siteGroupMemberIds({ ...base, assignments: [assignment("dsp-2", "site-maple", "2026-12-20")] }), [],
    "a future start has not joined yet");
});

test("a one-person assignment does not join the house group", () => {
  const ids = siteGroupMemberIds({
    site: SITE,
    memberships: members([["dsp-2", "site-oak"]]),
    assignments: [assignment("dsp-2", "site-maple", "2026-12-01", null, "person-1")],
    today: TODAY,
    isEligible: everyoneEligible,
  });
  assert.deepEqual(ids, []);
});

test("other agencies, expired access and roles that cannot message are never members", () => {
  const ids = siteGroupMemberIds({
    site: SITE,
    memberships: members([
      ["other-agency", "site-maple", null, "agency-b"],
      ["expired", "site-maple", "2026-12-16"],
      ["auditor", "site-maple"],
      ["dsp-1", "site-maple"],
    ]),
    assignments: [],
    today: TODAY,
    isEligible: (userId) => userId !== "auditor",
  });
  assert.deepEqual(ids, ["dsp-1"]);
});

test("a thread row without a kind reads as a direct conversation", () => {
  const view = assembleThreadView({
    thread: {
      id: "t", agencyId: "a", subject: "", individualId: null, createdBy: "u",
      createdAt: "2026-12-17T00:00:00Z", lastMessageAt: "2026-12-17T00:00:00Z",
    },
    participants: [],
    messages: [],
    nameFor: () => "",
    roleFor: () => "",
    individualName: null,
    selfUserId: "u",
  });
  assert.equal(view.kind, "direct");
  assert.equal(view.siteId, null);
});

test("no raw policy text reaches the screen; app sentences pass through", () => {
  const fallback = "That didn't go through. Please try again.";
  for (const raw of [
    'new row violates row-level security policy for table "message_threads"',
    'new row violates row-level security policy for table "message_participants"',
    "permission denied for table messages",
    'duplicate key value violates unique constraint "message_participants_pkey"',
    "Could not find the function public.create_message_thread in the schema cache",
    "Failed to fetch",
  ]) {
    assert.equal(plainErrorMessage(new Error(raw), fallback), fallback, raw);
  }
  assert.equal(
    plainErrorMessage(new Error("Choose at least one staff member."), fallback),
    "Choose at least one staff member.",
  );
  assert.equal(plainErrorMessage("not an error", fallback), fallback);
});
