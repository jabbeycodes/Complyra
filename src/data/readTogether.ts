type Row = Record<string, unknown>;
type Reply = PromiseLike<{ data: unknown; error: unknown; count: number | null }>;

/** Keeps the address of a request well under what servers accept. */
const MOST_IDS = 50;

/**
 * The API stops a long reply at its row limit without an error, so a reply
 * shorter than its own count is asked for again in halves: a missing row would
 * read as a record the person does not have.
 */
async function readWhole(ids: string[], read: (ids: string[]) => Reply): Promise<Row[]> {
  const inParts = async (size: number) => {
    const parts: string[][] = [];
    for (let i = 0; i < ids.length; i += size) parts.push(ids.slice(i, i + size));
    return (await Promise.all(parts.map((part) => readWhole(part, read)))).flat();
  };
  if (ids.length > MOST_IDS) return inParts(MOST_IDS);
  const { data, error, count } = await read(ids);
  if (error) throw error;
  if (count === null) throw new Error("The reply did not say how many rows there are.");
  const rows = (data ?? []) as Row[];
  if (count <= rows.length) return rows;
  if (ids.length === 1) throw new Error("One person's rows do not fit in a reply.");
  return inParts(Math.ceil(ids.length / 2));
}

/**
 * One person's rows, read together with everyone else's asked for in the same
 * moment. Lists of staff ask for each person separately; those calls wait for
 * the end of the current turn and become one request.
 *
 * Nothing is kept: each group is read after everyone in it has asked. A person
 * asked for alone is read with `one`. So is everyone when the group read is
 * refused, so that each person's own read decides what they get.
 */
export function readTogether(
  ownerColumn: string,
  one: (id: string) => Promise<Row[]>,
  many: (ids: string[]) => Reply,
): (id: string) => Promise<Row[]> {
  const readGroup = async (ids: string[]): Promise<Map<string, Promise<Row[]>>> => {
    const rows = ids.length > 1 ? await readWhole(ids, many).catch(() => null) : null;
    if (!rows) return new Map(ids.map((id) => [id, one(id)]));
    const byOwner = new Map<string, Row[]>(ids.map((id) => [id, []]));
    for (const row of rows) byOwner.get(String(row[ownerColumn]))?.push(row);
    return new Map([...byOwner].map(([id, own]) => [id, Promise.resolve(own)]));
  };
  let group: { ids: Set<string>; reads: Promise<Map<string, Promise<Row[]>>> } | null = null;
  return async (id) => {
    if (!group) {
      const ids = new Set<string>();
      const reads = new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
        group = null;
        return readGroup([...ids]);
      });
      group = { ids, reads };
    }
    group.ids.add(id);
    return (await group.reads).get(id)!;
  };
}
