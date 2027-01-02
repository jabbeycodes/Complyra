/**
 * Fills the fictional Evergreen Care agency so every screen has something to
 * show. Rows come from src/data/evergreenShowcase.ts. Safe to run again: rows
 * on file are kept or refreshed by id. It never creates or changes a sign-in
 * account and never writes outside the Evergreen agency.
 *
 * With a service key (local or CI; seed:evergreen calls this for you):
 *   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… npm run seed:evergreen-showcase
 * The public key is for the staff steps: they run signed in, under the same access rules as the app.
 *
 * Through the Management API's SQL endpoint, when no service key is at hand:
 *   npm run -s seed:evergreen-showcase -- --read-sql           prints the query for what is on file
 *   npm run -s seed:evergreen-showcase -- --sql on-file.json   prints the SQL to apply
 *   SUPABASE_URL=… SUPABASE_ANON_KEY=… npm run seed:evergreen-showcase -- --files on-file.json
 *                                                              uploads the files as the demo administrator
 *   … npm run seed:evergreen-showcase -- --staff on-file.json  after the SQL: the steps only staff can do
 *
 * On the hosted project the demo staff are read-only: open the demo first (docs/public-demo.md).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { jsPDF } from "jspdf";
import { buildEvergreenShowcase, SHOWCASE_EXISTING, SHOWCASE_USERNAMES, type ShowcaseFile, type ShowcaseRow, type ShowcaseWrite } from "../src/data/evergreenShowcase.ts";
import { AGENCY_ID, emailFor } from "../src/data/seed.ts";
import { DEMO_PASSWORD } from "../src/data/types.ts";

interface OnFile {
  users: Record<string, string>;
  others: { id: string; name: string; dspSite?: string | null }[];
  existing: Record<string, ShowcaseRow[]>;
}

/** The QA team's tester sign-ins on the hosted demo ("qa.hr", …). They sit in every staff list, so their files are filled too. */
const TESTER_PREFIX = "qa.";

/** PostgREST and SQL both need one column list per statement. */
function byColumns(rows: ShowcaseRow[]): ShowcaseRow[][] {
  const groups = new Map<string, ShowcaseRow[]>();
  for (const row of rows) {
    const key = Object.keys(row).sort().join();
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()];
}

function fileBytes(file: ShowcaseFile): Uint8Array {
  if (file.asset) return readFileSync(fileURLToPath(new URL(`./seed-assets/evergreen/${file.asset}`, import.meta.url)));
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  doc.setFontSize(20).text(file.pdf!.title, 56, 80);
  doc.setFontSize(12).text("Evergreen Care. Fictional record for demonstration only.", 56, 104);
  doc.setFontSize(13).text(file.pdf!.lines.flatMap((line) => doc.splitTextToSize(line, 500) as string[]), 56, 144, { lineHeightFactor: 1.6 });
  return new Uint8Array(doc.output("arraybuffer"));
}

async function uploadFiles(client: SupabaseClient, files: ShowcaseFile[]) {
  let added = 0;
  const upload = async (file: ShowcaseFile) => {
    const { error } = await client.storage.from(file.bucket).upload(file.path, fileBytes(file), { contentType: file.contentType, upsert: false });
    if (!error) added += 1;
    else if (!/already exists|duplicate/i.test(error.message)) throw new Error(`${file.bucket}/${file.path}: ${error.message}`);
  };
  for (let from = 0; from < files.length; from += 6) await Promise.all(files.slice(from, from + 6).map(upload));
  console.log(`Evergreen showcase files: ${added} added, ${files.length - added} already there.`);
}

/** Every id about to be written, by table, for tables that carry an agency. */
export function plannedIds(writes: ShowcaseWrite[]): Map<string, string[]> {
  const ids = new Map<string, Set<string>>();
  for (const { table, rows } of writes) {
    for (const row of rows) if (row.id && row.agency_id) ids.set(table, (ids.get(table) ?? new Set()).add(String(row.id)));
  }
  return new Map([...ids].map(([table, set]) => [table, [...set]]));
}

/** An upsert by id would take over another agency's row, so stop before the first write if any id is theirs. */
export async function refuseForeignRows(client: SupabaseClient, writes: ShowcaseWrite[]) {
  for (const [table, ids] of plannedIds(writes)) {
    for (let from = 0; from < ids.length; from += 100) {
      const { data, error } = await client.from(table).select("id").in("id", ids.slice(from, from + 100)).neq("agency_id", AGENCY_ID).limit(1);
      if (error) throw new Error(`${table}: ${error.message}`);
      if (data.length) throw new Error(`${table}: row ${data[0].id} belongs to another agency. Nothing was written.`);
    }
  }
}

async function writeRows(client: SupabaseClient, writes: ShowcaseWrite[]) {
  for (const write of writes) {
    for (const rows of byColumns(write.rows)) {
      const results = write.mode === "update"
        ? await Promise.all(rows.map(({ id, ...change }) => client.from(write.table).update(change).eq("id", id as string).eq("agency_id", AGENCY_ID)))
        : [await client.from(write.table).upsert(rows, { onConflict: write.conflict, ignoreDuplicates: write.mode === "insert" })];
      const failed = results.find((result) => result.error);
      if (failed?.error) throw new Error(`${write.table}: ${failed.error.message}`);
    }
  }
}

/** Signs in as one fictional staff member with the published demo password. */
async function asStaff<T>(url: string, publicKey: string, username: string, expectedId: string, work: (client: SupabaseClient, userId: string) => Promise<T>): Promise<T> {
  const client = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email: emailFor(username.replace(".", " ")), password: DEMO_PASSWORD });
  if (error) throw new Error(`Demo sign-in ${username}: ${error.message}`);
  try {
    if (data.user.id !== expectedId) throw new Error(`Demo sign-in ${username} is not the person on file. Read what is on file again.`);
    return await work(client, data.user.id);
  } finally {
    await client.auth.signOut({ scope: "local" });
  }
}

/** What only the person can do: the nurse signs the reconciliations, and staff confirm their published shifts. */
async function staffSteps(url: string, publicKey: string, users: Record<string, string>, asNurse: ShowcaseWrite[]) {
  if (asNurse.length) await asStaff(url, publicKey, "cameron.price", users["cameron.price"], (client) => writeRows(client, asNurse));
  let confirmed = 0;
  for (const username of SHOWCASE_USERNAMES) {
    await asStaff(url, publicKey, username, users[username], async (client, userId) => {
      const { data, error } = await client.from("hr_shifts").select("id").eq("agency_id", AGENCY_ID).eq("staff_id", userId).eq("status", "published").is("acknowledged_at", null);
      if (error) throw new Error(`hr_shifts: ${error.message}`);
      for (const shift of data) {
        const result = await client.rpc("acknowledge_shift", { p_shift_id: shift.id });
        if (result.error) throw new Error(`acknowledge_shift: ${result.error.message}`);
        confirmed += 1;
      }
    });
  }
  console.log(`Evergreen showcase staff steps: ${asNurse[0]?.rows.length ?? 0} reconciliations signed, ${confirmed} shifts confirmed.`);
}

export async function seedEvergreenShowcase(admin: SupabaseClient, url: string, publicKey: string | undefined, now = new Date()) {
  if (!publicKey) throw new Error("Set SUPABASE_ANON_KEY: the staff steps sign in with the public key.");
  const started = new Date().toISOString();
  const members = await admin.from("memberships").select("user_id,role_key,site_id").eq("agency_id", AGENCY_ID);
  if (members.error) throw new Error(`memberships: ${members.error.message}`);
  const { data: profiles, error } = await admin.from("profiles").select("id,username,full_name").in("id", members.data.map((row) => row.user_id)).order("username");
  if (error) throw new Error(`profiles: ${error.message}`);
  const people = profiles.filter((row) => (SHOWCASE_USERNAMES as readonly string[]).includes(row.username));
  const others = profiles.filter((row) => String(row.username).startsWith(TESTER_PREFIX))
    .map((row) => ({ id: row.id as string, name: row.full_name as string, dspSite: members.data.find((seat) => seat.user_id === row.id && seat.role_key === "dsp")?.site_id ?? null }));
  const existing: OnFile["existing"] = {};
  for (const [table, columns] of Object.entries(SHOWCASE_EXISTING)) {
    existing[table] = [];
    for (let from = 0; ; from += 1000) {
      const page = await admin.from(table).select(columns).eq("agency_id", AGENCY_ID).order(columns.split(",")[0]).range(from, from + 999);
      if (page.error) throw new Error(`${table}: ${page.error.message}`);
      existing[table].push(...(page.data as unknown as ShowcaseRow[]));
      if (page.data.length < 1000) break;
    }
  }
  const users = Object.fromEntries(people.map((row) => [row.username, row.id]));
  const { writes, files, asNurse } = buildEvergreenShowcase({ now, users, others, existing });
  await refuseForeignRows(admin, [...writes, ...asNurse]);
  await uploadFiles(admin, files);
  await writeRows(admin, writes);
  await staffSteps(url, publicKey, users, asNurse);
  const notices = await admin.from("notifications").update({ read_at: now.toISOString() }).eq("agency_id", AGENCY_ID).is("read_at", null).in("type", SEED_NOTICES).gte("created_at", started);
  if (notices.error) throw new Error(`notifications: ${notices.error.message}`);
  console.log(`Evergreen showcase: ${writes.reduce((sum, write) => sum + write.rows.length, 0)} rows across ${new Set(writes.map((write) => write.table)).size} tables.`);
}

/** Publishing shifts and signing sheets tells staff. Those notices are the seed's own, so they arrive read. */
const SEED_NOTICES = ["hr.shift_scheduled", "training.submitted", "training.approved"];

const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;

export function readSql(): string {
  const tables = Object.entries(SHOWCASE_EXISTING).map(([table, columns]) =>
    `${quote(table)}, (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from (select ${columns} from public.${table} where agency_id = ${quote(AGENCY_ID)}) r)`);
  const usernames = SHOWCASE_USERNAMES.map(quote).join(", ");
  return `select jsonb_build_object(
  'users', (select jsonb_object_agg(p.username, p.id) from public.profiles p join public.memberships m on m.user_id = p.id where m.agency_id = ${quote(AGENCY_ID)} and p.username in (${usernames})),
  'others', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'dspSite', case when m.role_key = 'dsp' then m.site_id end) order by p.username), '[]') from public.profiles p join public.memberships m on m.user_id = p.id where m.agency_id = ${quote(AGENCY_ID)} and p.username like ${quote(`${TESTER_PREFIX}%`)}),
  'existing', jsonb_build_object(${tables.join(",\n    ")})) as on_file;`;
}

/** Stops the whole transaction when the file is stale: a person who is not that Evergreen member, or an id another agency holds. */
function guardSql(writes: ShowcaseWrite[], { users, others }: Pick<OnFile, "users" | "others">): string {
  const agency = quote(AGENCY_ID);
  const people = [...Object.entries(users).map(([name, id]) => ({ id, name })), ...others.map(({ id }) => ({ id, name: null }))];
  const checks = [...plannedIds(writes)].map(([table, ids]) =>
    `  if exists (select 1 from public.${table} where agency_id <> ${agency} and id = any (${quote(`{${ids.join(",")}}`)}::uuid[])) then raise exception '${table}: a row belongs to another agency'; end if;`);
  return `do $guard$ begin
  if exists (select 1 from jsonb_to_recordset(${quote(JSON.stringify(people))}::jsonb) as f(id uuid, name text) where not exists (
    select 1 from public.memberships m join public.profiles p on p.id = m.user_id
    where m.agency_id = ${agency} and p.id = f.id and case when f.name is null then p.username like ${quote(`${TESTER_PREFIX}%`)} else p.username = f.name end)) then raise exception 'on-file staff are not the current Evergreen members'; end if;
${checks.join("\n")}
end $guard$;`;
}

export function applySql(writes: ShowcaseWrite[], people: Pick<OnFile, "users" | "others">): string {
  const statements = writes.flatMap((write) => byColumns(write.rows).map((rows) => {
    const columns = Object.keys(rows[0]);
    const from = `jsonb_populate_recordset(null::public.${write.table}, ${quote(JSON.stringify(rows))}::jsonb) r`;
    if (write.mode === "update") {
      return `update public.${write.table} t set ${columns.filter((name) => name !== "id").map((name) => `${name} = r.${name}`).join(", ")} from ${from} where t.id = r.id and t.agency_id = ${quote(AGENCY_ID)};`;
    }
    const insert = `insert into public.${write.table} as t (${columns.join(", ")}) select ${columns.map((name) => `r.${name}`).join(", ")} from ${from}`;
    return write.mode === "insert"
      ? `${insert} on conflict do nothing;`
      : `${insert} on conflict (${write.conflict}) do update set ${columns.filter((name) => name !== "id").map((name) => `${name} = excluded.${name}`).join(", ")} where t.agency_id = ${quote(AGENCY_ID)};`;
  }));
  const notices = `update public.notifications set read_at = now() where agency_id = ${quote(AGENCY_ID)} and read_at is null and type in (${SEED_NOTICES.map(quote).join(", ")}) and created_at >= transaction_timestamp();`;
  return ["begin;", guardSql(writes, people), ...statements, notices, "commit;"].join("\n"); // All or nothing.
}

/** Accepts the plain object or the SQL endpoint's [{ on_file }] reply. */
function onFile(path: string): OnFile {
  const reply = JSON.parse(readFileSync(path, "utf8"));
  return Array.isArray(reply) ? reply[0].on_file : reply;
}

async function main() {
  const [mode, path] = process.argv.slice(2);
  if (mode === "--read-sql") return console.log(readSql());
  if (mode === "--sql") {
    const found = onFile(path);
    return console.log(applySql(buildEvergreenShowcase({ now: new Date(), ...found }).writes, found));
  }
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  const publicKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !publicKey) throw new Error("Set SUPABASE_URL and SUPABASE_ANON_KEY first.");
  if (mode !== "--files" && mode !== "--staff") {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceKey) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY first.");
    return seedEvergreenShowcase(createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }), url, publicKey);
  }
  const found = onFile(path);
  const { files, asNurse } = buildEvergreenShowcase({ now: new Date(), ...found });
  if (mode === "--staff") return staffSteps(url, publicKey, found.users, asNurse);
  await asStaff(url, publicKey, "sarah.mitchell", found.users["sarah.mitchell"], (client) => uploadFiles(client, files));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
