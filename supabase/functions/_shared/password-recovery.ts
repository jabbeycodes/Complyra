import { accountLink } from "./account-link.ts";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export function recoveryLink(token: string) {
  const fallback = "https://secure.complyrer.com";
  const origin = Deno.env.get("ACTIVATION_APP_URL") ?? fallback;
  return accountLink(origin, "set-password", token) ?? accountLink(fallback, "set-password", token)!;
}
