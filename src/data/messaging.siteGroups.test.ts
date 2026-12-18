import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assembleThreadView,
  houseGroupIntroText,
  siteGroupMemberIds,
  siteGroupMemberReasons,
  siteGroupReasonLabel,
} from "./messaging";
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

/**
 * T489 (D66 Therap parity + D67): oversight scope counts as site staff. A
 * program manager oversees every site in the agency (private.can_read_site's
 * role branch), so she is in each site's group even with no home house.
 */
function roleMembers(
  rows: Array<[userId: string, roleKey: string, siteId: string | null, expiresOn?: string | null, agencyId?: string]>,
) {
  return rows.map(([userId, roleKey, siteId, expiresOn = null, agencyId = "agency-a"]) => ({
    userId, roleKey, siteId, expiresOn, agencyId,
  }));
}
const OAK = { id: "site-oak", agencyId: "agency-a" };

test("T489: an agency-wide PM overseeing a house is in its group, by oversight", () => {
  const input = {
    site: SITE,
    memberships: roleMembers([["dsp-1", "dsp", "site-maple"], ["pm-1", "program_manager", null]]),
    assignments: [],
    today: TODAY,
    isEligible: everyoneEligible,
  };
  assert.deepEqual(siteGroupMemberIds(input), ["dsp-1", "pm-1"]);
  assert.equal(siteGroupMemberReasons(input).get("pm-1"), "oversight");
  assert.equal(siteGroupMemberReasons(input).get("dsp-1"), "home");
  assert.equal(siteGroupReasonLabel("oversight"), "house oversight");
});

test("T489: a PM overseeing two houses is in both groups", () => {
  const memberships = roleMembers([["pm-1", "program_manager", null]]);
  for (const site of [SITE, OAK]) {
    assert.deepEqual(
      siteGroupMemberIds({ site, memberships, assignments: [], today: TODAY, isEligible: everyoneEligible }),
      ["pm-1"], site.id);
  }
});

test("T489: home house and assignments still win as the reason for a PM", () => {
  const input = {
    site: SITE,
    memberships: roleMembers([["pm-home", "program_manager", "site-maple"], ["pm-assigned", "program_manager", "site-oak"]]),
    assignments: [assignment("pm-assigned", "site-maple", "2026-12-01")],
    today: TODAY,
    isEligible: everyoneEligible,
  };
  const reasons = siteGroupMemberReasons(input);
  assert.equal(reasons.get("pm-home"), "home");
  assert.equal(reasons.get("pm-assigned"), "assignment");
});

test("T489: removing oversight removes membership (role change, expiry, messaging off)", () => {
  const base = { site: SITE, assignments: [], today: TODAY, isEligible: everyoneEligible };
  assert.deepEqual(siteGroupMemberIds({ ...base, memberships: roleMembers([["pm-1", "hr", null]]) }), [],
    "no longer a program manager");
  assert.deepEqual(siteGroupMemberIds({ ...base, memberships: roleMembers([["pm-1", "program_manager", null, "2026-12-16"]]) }), [],
    "access expired");
  assert.deepEqual(siteGroupMemberIds({ ...base, memberships: roleMembers([["pm-1", "program_manager", null]]), isEligible: () => false }), [],
    "account off or role cannot message");
});

test("T489: oversight never crosses agencies, and roles outside the ruling are not added by oversight", () => {
  const ids = siteGroupMemberIds({
    site: SITE,
    memberships: roleMembers([
      ["pm-other-agency", "program_manager", null, null, "agency-b"],
      ["admin", "administrator", null],
      ["hr", "hr", null],
      ["floating-hm", "house_manager", null],
      ["nurse", "nurse", null],
    ]),
    assignments: [],
    today: TODAY,
    isEligible: everyoneEligible,
  });
  assert.deepEqual(ids, []);
});

test("T489: the inbox only promises a house group the viewer actually has", () => {
  assert.equal(houseGroupIntroText(null), "", "nothing is promised while the list loads");
  const none = houseGroupIntroText([{ kind: "direct" }]);
  assert.doesNotMatch(none, /set up for you/);
  assert.equal(none,
    "No house group is in your list. House groups are set up automatically for staff who work at or oversee a house.");
  assert.equal(houseGroupIntroText([]), none, "an empty inbox is not promised a group either");
  assert.match(houseGroupIntroText([{ kind: "site_group" }, { kind: "direct" }]),
    /^Your house group is set up for you and includes everyone who works at or oversees that house\.$/);
  assert.match(houseGroupIntroText([{ kind: "site_group" }, { kind: "site_group" }]),
    /^Your house groups are set up for you\./);
});
