import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Everything one training profile is built from, as the database sent it.
 *
 * Compliance verdicts, the clearance list and the Binder Board each want the
 * profile of every staff member at once. Read one person at a time, that was
 * about ten requests each. Here a group is read with one request per table and
 * the rows are handed back to the person they belong to.
 */
type Row = Record<string, unknown>;

export interface TrainingProfileRows {
  fullName: string;
  requirements: Row[];
  signoffs: Row[];
  checklists: Row[];
  people: Row[];
  countersignatures: Row[];
  sessions: Row[];
  returns: Row[];
  records: Row[];
  waivers: Row[];
  completions: Row[];
  sites: Row[];
}

const unique = (values: unknown[]) => [...new Set(values.filter(Boolean).map(String))];

/** The Individuals a profile names. */
export const profilePersonIds = (rows: Pick<TrainingProfileRows, "requirements" | "checklists">) =>
  unique([...rows.requirements, ...rows.checklists].map((row) => row.individual_id));

/** The homes a profile names. */
export const profileHomeIds = (rows: Omit<TrainingProfileRows, "sites" | "fullName">) => {
  const onChart = new Set(rows.checklists.map((row) => String(row.individual_id)));
  return unique([
    ...[...rows.requirements, ...rows.countersignatures, ...rows.sessions],
    ...rows.people.filter((row) => onChart.has(String(row.id))),
  ].map((row) => row.site_id));
};

interface Reply { data: unknown; error: unknown; count: number | null }

/** Keeps the address of a request well under what servers accept. */
const MOST_IDS = 50;
/**
 * Access is checked per row, and sign-offs (about 77 a person) take longest to
 * check. A few people per request stays far from the database's 8-second limit.
 */
const MOST_SIGNERS = 5;

/**
 * One request for a list of ids. The API stops a long reply at its row limit
 * without an error, so a reply shorter than its own count is asked for again
 * in halves: a missing line would read as training that was never done.
 */
async function readFor(
  ids: string[],
  read: (ids: string[]) => PromiseLike<Reply>,
  most = MOST_IDS,
): Promise<Row[]> {
  if (ids.length === 0) return [];
  const inParts = async (size: number) => {
    const parts: string[][] = [];
    for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
    return (await Promise.all(parts.map((part) => readFor(part, read, most)))).flat();
  };
  if (ids.length > most) return inParts(most);
  const { data, error, count } = await read(ids);
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  return ids.length > 1 && count !== null && count > rows.length ? inParts(Math.ceil(ids.length / 2)) : rows;
}

/**
 * Rows for each person in `userIds`. Throws if any read is refused, so the
 * caller can ask for each person separately: one refusal must not leave a
 * whole group looking untrained.
 */
export async function readTrainingProfileRows(
  client: SupabaseClient,
  agencyId: string,
  userIds: string[],
  lineColumns: string,
): Promise<Map<string, TrainingProfileRows>> {
  const counted = { count: "exact" } as const;
  const own = (table: string, person = "user_id") =>
    readFor(userIds, (ids) => client.from(table).select("*", counted).eq("agency_id", agencyId).in(person, ids));
  const [names, lines, checklists, countersignatures, sessions, returns, records, waivers, completions] =
    await Promise.all([
      readFor(userIds, (ids) => client.from("profiles").select("id, full_name", counted).in("id", ids)),
      readFor(userIds, (ids) =>
        client
          .from("training_requirements")
          .select(lineColumns, counted)
          .eq("agency_id", agencyId)
          .in("user_id", ids)
          .order("created_at", { ascending: true })),
      own("training_checklists", "staff_user_id"),
      own("training_countersignatures"),
      own("training_sessions"),
      own("training_sheet_returns"),
      own("training_sheet_records"),
      own("training_hours_waivers"),
      own("training_course_completions"),
    ]);

  const personOfLine = new Map(lines.map((row) => [String(row.id), String(row.user_id)]));
  const [signoffs, people] = await Promise.all([
    // By the line's owner: hundreds of line ids would not fit in an address.
    readFor(unique(lines.map((row) => row.user_id)), (ids) =>
      client
        .from("training_signoffs")
        .select("*, training_requirements!inner()", counted)
        .eq("training_requirements.agency_id", agencyId)
        .in("training_requirements.user_id", ids), MOST_SIGNERS),
    readFor(profilePersonIds({ requirements: lines, checklists }), (ids) =>
      client.from("individuals").select("id, full_name, site_id", counted).in("id", ids)),
  ]);
  const sites = await readFor(
    profileHomeIds({
      requirements: lines, signoffs, checklists, people, countersignatures, sessions, returns, records, waivers, completions,
    }),
    (ids) => client.from("sites").select("id, name", counted).in("id", ids),
  );

  const nameOf = new Map(names.map((row) => [String(row.id), row.full_name as string | null]));
  const by = (rows: Row[], person: (row: Row) => unknown) => {
    const groups = new Map<unknown, Row[]>();
    for (const row of rows) groups.set(person(row), [...(groups.get(person(row)) ?? []), row]);
    return (userId: string) => groups.get(userId) ?? [];
  };
  const owner = (row: Row) => row.user_id;
  const of = {
    requirements: by(lines, owner),
    signoffs: by(signoffs, (row) => personOfLine.get(String(row.requirement_id))),
    checklists: by(checklists, (row) => row.staff_user_id),
    countersignatures: by(countersignatures, owner),
    sessions: by(sessions, owner),
    returns: by(returns, owner),
    records: by(records, owner),
    waivers: by(waivers, owner),
    completions: by(completions, owner),
  };
  return new Map(
    userIds.map((userId) => [userId, {
      fullName: nameOf.get(userId) ?? "Unassigned",
      requirements: of.requirements(userId),
      signoffs: of.signoffs(userId),
      checklists: of.checklists(userId),
      countersignatures: of.countersignatures(userId),
      sessions: of.sessions(userId),
      returns: of.returns(userId),
      records: of.records(userId),
      waivers: of.waivers(userId),
      completions: of.completions(userId),
      // Names only, looked up by id, so the group's lists serve everyone.
      people,
      sites,
    }]),
  );
}
