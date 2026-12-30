/**
 * T834: a signed Rights packet in force and an unsigned one started later are
 * two records. The signed one is the status; these are the words for the other.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConsentRegister } from "../../data/consents";
import { rightsPacketStatusFor, type RightsPacket } from "../../data/rightsPackets";
import { coverageRows, openRightsView, rightsBadge } from "./consentsView";

const TODAY = "2026-12-01";
const register: ConsentRegister = {
  types: [], records: [], revocations: [],
  individuals: [{ id: "p1", agencyId: "ag", siteId: "s1", fullName: "Ellis Hart" }],
};
const signedRights = (individualId: string, packetOn: string): RightsPacket => ({
  id: `r-${individualId}`, individualId, status: "signed", packetOn, signerName: "A", createdAt: `${packetOn}T00:00:00Z`,
  reviewedBy: "HM", signer: { printedName: "A", authority: "Self", authorityOther: "", signature: "A", witness: "W", accepted: true },
} as unknown as RightsPacket);

const startedRights = (createdAt: string): RightsPacket => ({
  id: `open-${createdAt}`, individualId: "p1", status: "awaiting_signature", packetOn: null, signerName: "Dana Hart",
  createdAt, reviewedBy: "", signer: null, signedAt: null,
} as unknown as RightsPacket);
const recordedRights = (packetOn: string, signedAt: string): RightsPacket =>
  ({ ...signedRights("p1", packetOn), signedAt });
const openView = (packets: RightsPacket[], today: string) => openRightsView(packets, rightsPacketStatusFor(packets, today));

test("T834: an unsigned packet started after the signed one reads as its renewal, and the signed one still counts", () => {
  const packets = [recordedRights("2026-12-04", "2026-12-04T18:00:00Z"), startedRights("2026-12-07T18:00:00+00:00")];
  const view = openView(packets, "2026-12-30");
  assert.equal(view?.title, "Renewal started, not signed yet");
  assert.equal(view?.detail, "Started Dec 7, 2026. Waiting for Dana Hart to sign. The signed packet above still counts until Dec 4, 2027.");
  assert.equal(view?.recordLabel, "Record renewal signature");
  assert.equal(view?.fileLabel, "File signed renewal");
  // The verdict itself is unchanged: signed and current.
  const status = rightsPacketStatusFor(packets, "2026-12-30");
  assert.equal(status.kind, "signed_current");
  assert.deepEqual(rightsBadge(status), rightsBadge(rightsPacketStatusFor([packets[0]], "2026-12-30")));
});

test("T834: once the signed packet is past its renewal date, the renewal does not claim it still counts", () => {
  const view = openView([recordedRights("2025-12-04", "2025-12-04T18:00:00Z"), startedRights("2026-12-07T18:00:00Z")], "2026-12-30");
  assert.equal(view?.detail, "Started Dec 7, 2026. Waiting for Dana Hart to sign. The signed packet above was due for renewal Dec 4, 2026.");
});

test("T834: a packet left unsigned from before the signed one is not called a renewal", () => {
  const view = openView([recordedRights("2026-12-04", "2026-12-04T18:00:00Z"), startedRights("2026-12-01T18:00:00Z")], "2026-12-30");
  assert.equal(view?.title, "Another packet, not signed yet");
  assert.match(view!.detail, /^Started Dec 1, 2026, before the packet above was signed\. /);
  assert.equal(view?.recordLabel, "Record signature");
});

test("T834: with no signed packet, or none open, there is nothing to tell apart", () => {
  assert.equal(openView([startedRights("2026-12-07T18:00:00Z")], "2026-12-30"), null);
  assert.equal(openView([recordedRights("2026-12-04", "2026-12-04T18:00:00Z")], "2026-12-30"), null);
  assert.equal(openRightsView(null, rightsPacketStatusFor(null)), null);
});

test("T834: a row knows its renewal is already started, without changing whether it needs action", () => {
  const due = recordedRights("2025-12-20", "2025-12-20T18:00:00Z");
  const rows = (rightsPackets: RightsPacket[]) =>
    coverageRows({ register, rightsPackets, consentPackets: [], roleKey: "house_manager", today: TODAY })[0];
  const without = rows([due]);
  const withRenewal = rows([due, startedRights("2026-11-30T18:00:00Z")]);
  assert.equal(without.openRights, null);
  assert.equal(withRenewal.openRights?.status, "awaiting_signature");
  assert.equal(withRenewal.needsAction, without.needsAction);
  assert.deepEqual(withRenewal.rightsBadge, without.rightsBadge);
});
