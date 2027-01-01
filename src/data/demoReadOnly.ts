/**
 * The published demo sign-in can look around and change nothing. The server
 * decides (supabase/migrations/20270101180000_public_demo_read_only.sql);
 * this only puts its refusal in plain words.
 * Keep the sentence in step with supabase/functions/_shared/demo-lock.ts.
 */
export const DEMO_READ_ONLY_MESSAGE = "This is the shared demo, so changes are not saved.";

/** PostgreSQL's read_only_sql_transaction. */
const READ_ONLY = "25006";

export function isReadOnlyRefusal(error: { code?: string } | null | undefined) {
  return error?.code === READ_ONLY;
}

/**
 * Rewords a refused write for a demo visitor, wherever the app made it.
 * Supabase gives the same code to everyone when a project runs out of disk,
 * so the server is asked whether this caller is the demo first.
 */
export function demoReadOnlyFetch(send: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const response = await send(input, init);
    if (response.ok) return response;
    const url = input instanceof Request ? input.url : String(input);
    const rest = url.indexOf("/rest/v1/");
    if (rest < 0) return response;
    const refusal = await response.clone().json().catch(() => null);
    if (!isReadOnlyRefusal(refusal)) return response;
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set("Content-Type", "application/json");
    const locked = await send(`${url.slice(0, rest)}/rest/v1/rpc/demo_writes_locked`, { method: "POST", headers, body: "{}" })
      .then((answer) => (answer.ok ? answer.json() : false))
      .catch(() => false);
    if (locked !== true) return response;
    return new Response(JSON.stringify({ ...refusal, message: DEMO_READ_ONLY_MESSAGE }), {
      status: response.status,
      statusText: response.statusText,
      headers: { "Content-Type": "application/json" },
    });
  };
}
