// Employee activation and password recovery both send a password-setting link
// through the configured transactional email sender.
export function accountLink(origin: string, route: "employee-activate" | "set-password", token: string) {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.hash = `/${route}/${token}`;
    return url.href;
  } catch {
    return null;
  }
}

export async function sendAccountLinkEmail(email: string, subject: string, message: string) {
  const key = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("ACTIVATION_EMAIL_FROM");
  if (!key || !from) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [email], subject, text: message }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
