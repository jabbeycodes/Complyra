/**
 * The monthly report (#96) on the shared demo, which can look around and change
 * nothing (#720). The real HostedApi and Supabase client run; the server is a
 * stand-in that answers reads and refuses every write, as the database does.
 */
import { test, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { installDom } from "../dashboards/dashboardTestHarness";
import { HostedApi } from "../../data/hostedApi";
import { DEMO_READ_ONLY_MESSAGE, demoReadOnlyFetch } from "../../data/demoReadOnly";
import { centralTodayIso } from "../../data/menuRecords";

let rtl: typeof import("@testing-library/react");
let Report: typeof import("./MonthlyShiftReport").default;
let Host: typeof import("../../components/ConfirmDialog").ConfirmDialogHost;

const month = centralTodayIso().slice(0, 7);
const AT = "2026-12-20T15:04:05.123456+00:00";
const row = (over: Record<string, unknown> = {}) => ({
  id: "r1", agency_id: "a1", individual_id: "i1", program_id: "p1", month, narrative: "A calm month.",
  signed_by: null, signed_by_name: "", signed_by_title: "", signed_at: null, signed_versions: [],
  created_by: "u1", created_by_name: "Pat Manager", created_at: AT, updated_at: AT, ...over,
});

before(async () => {
  installDom();
  rtl = await import("@testing-library/react");
  Report = (await import("./MonthlyShiftReport")).default;
  Host = (await import("../../components/ConfirmDialog")).ConfirmDialogHost;
});
afterEach(() => rtl.cleanup());

/** The report over a demo server holding `saved`; returns the writes it was sent. */
function openOnDemo(saved: ReturnType<typeof row> | null) {
  const writes: string[] = [];
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const serve: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/rpc/demo_writes_locked")) return answer(true);
    if (request.method !== "GET") {
      writes.push(request.method);
      return answer({ code: "25006", message: `cannot execute ${request.method} in a read-only transaction` }, 405);
    }
    assert.match(request.url, /shift_note_monthly_reports/);
    return answer(request.headers.get("Accept")?.includes("vnd.pgrst.object") ? saved : saved ? [saved] : []);
  };
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: demoReadOnlyFetch(serve) },
  }));
  const plan = {
    id: "p1", individualId: "i1", planYear: month.slice(0, 4), name: "Plan", effectiveOn: `${month}-01`, expiresOn: `${month}-28`,
    schedule: "per_shift", maxEntriesPerDay: 3, scoringMethodId: "m1", status: "approved", approvedAt: `${month}-01T12:00:00Z`,
    tasks: [{ id: "t1", programId: "p1", title: "Morning routine", instructions: "", sortOrder: 0 }],
  };
  Object.assign(api, {
    requireSession: async () => ({ userId: "u1", agencyId: "a1", roleKey: "program_manager", jobTitle: "Program Manager", permissions: {} }),
    getIspData: async () => ({ programs: [plan], scoringMethods: [], notes: [] }),
  });
  rtl.render(
    <>
      <Report
        individualId="i1" individualName="Individual One" individualIdLabel="ID-1" siteName="House One"
        loadBrand={async () => ({ agencyName: "Sample Agency" })} api={api} sessionName="Pat Manager"
        runIsp={(action) => action().then(() => true, () => false)}
        roleKey="program_manager" canWriteSummary staffTitles={{}} onClose={() => {}}
      />
      <Host />
    </>,
  );
  return writes;
}

const press = async (name: string) => rtl.fireEvent.click(await rtl.screen.findByRole("button", { name }));
const box = () => rtl.screen.findByRole("textbox") as Promise<HTMLTextAreaElement>;

for (const [what, saved, method] of [["a first", null, "POST"], ["a changed", row(), "PATCH"]] as const) {
  test(`${what} summary refused on the demo says so in plain words and keeps what was typed`, async () => {
    const writes = openOnDemo(saved);
    rtl.fireEvent.change(await box(), { target: { value: "Words typed on the demo." } });
    await press("Save draft");
    await rtl.screen.findByText(DEMO_READ_ONLY_MESSAGE);
    assert.deepEqual(writes, [method], "the server was asked once");
    assert.equal((await box()).value, "Words typed on the demo.");
    assert.doesNotMatch(document.body.textContent!, /transaction|Someone else changed/);
  });
}

test("a refused signature on the demo leaves the summary unsigned", async () => {
  const writes = openOnDemo(row());
  await box();
  await press("Sign summary");
  const ask = await rtl.screen.findByRole("alertdialog");
  rtl.fireEvent.click(rtl.within(ask).getByRole("button", { name: "Sign summary" }));
  await rtl.screen.findByText(DEMO_READ_ONLY_MESSAGE);
  assert.deepEqual(writes, ["PATCH"]);
  assert.equal((await box()).value, "A calm month.");
  assert.equal(rtl.screen.queryByRole("button", { name: "Re-open summary" }), null);
});
