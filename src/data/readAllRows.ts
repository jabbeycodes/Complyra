/**
 * T690 — reads every row a query matches, or fails.
 *
 * The hosted database returns 1,000 rows at most (max_rows) and does not say
 * when it stopped short, so a long list used to print as if it were complete.
 * Each page asks for the exact count, and the rows must add up to it: a list
 * that changed between pages, or came back short, is an error the caller can
 * put into words. It is never a shorter list.
 *
 * The query must end its order on a unique column (id), or pages can repeat
 * and skip rows.
 */
export const ROWS_PER_READ = 1000;

export interface RowPage {
  data: unknown[] | null;
  error: { message: string } | null;
  count: number | null;
}

export async function readAllRows(
  /** One page: select with { count: "exact" }, then .range(from, to). */
  page: (from: number, to: number) => PromiseLike<RowPage>,
  failure: string,
): Promise<Record<string, unknown>[]> {
  const rows = new Map<unknown, Record<string, unknown>>();
  let read = 0;
  let total: number | null = null;
  do {
    const { data, error, count } = await page(read, read + ROWS_PER_READ - 1);
    if (error) throw new Error(error.message || failure);
    if (count === null || (total !== null && count !== total)) throw new Error(failure);
    total = count;
    if (!data?.length) break;
    for (const row of data as Record<string, unknown>[]) rows.set(row.id, row);
    read += data.length;
  } while (read < total);
  if (rows.size !== total) throw new Error(failure);
  return [...rows.values()];
}
