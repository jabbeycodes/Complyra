/**
 * Creates (or resets) the sign-in that Apple App Review uses.
 *
 * App Review (Guideline 2.1) must be able to sign in. Store builds hide the
 * Evergreen demo button and the shared demo password, so the reviewer gets
 * their own administrator login inside the fictional Evergreen Care agency
 * on the hosted project. Run `npm run seed:evergreen` first if Evergreen is
 * not on that project yet.
 *
 * You choose the password. It is read from APP_REVIEW_PASSWORD and is never
 * printed or stored in the repo: paste it only into App Store Connect's
 * review notes.
 *
 *   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… APP_REVIEW_PASSWORD=… \
 *     npm run seed:app-review
 *
 * Running it again resets the password and makes sure the membership exists.
 * Never put the service role key in VITE_* or the browser.
 */
import { createClient } from "@supabase/supabase-js";
import { AGENCY_ID, DEMO_AGENCY_CODE } from "../src/data/seed.ts";

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.APP_REVIEW_PASSWORD ?? "";

if (!url || !serviceKey) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}
if (password.length < 12) {
  console.error("Set APP_REVIEW_PASSWORD to a new password of at least 12 characters.");
  process.exit(1);
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const EMAIL = "app.review@complyrer.com";
const USERNAME = "app.reviewer";
const FULL_NAME = "App Review";
const JOB_TITLE = "Administrator";

const metadata = {
  full_name: FULL_NAME,
  username: USERNAME,
  job_title: JOB_TITLE,
  home_agency_id: AGENCY_ID,
  must_change_password: false,
  email_verified: true,
};

async function findUserId(): Promise<string | null> {
  const { data, error } = await admin
    .from("profiles")
    .select("id")
    .or(`email.eq.${EMAIL},username.eq.${USERNAME}`)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.id as string | undefined) ?? null;
}

async function main() {
  const { data: agency, error: agencyError } = await admin
    .from("agencies")
    .select("id, status")
    .eq("id", AGENCY_ID)
    .maybeSingle();
  if (agencyError) throw new Error(agencyError.message);
  if (!agency) {
    throw new Error("Evergreen Care is not on this project. Run npm run seed:evergreen first.");
  }

  let userId = await findUserId();
  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      email: EMAIL,
      password,
      email_confirm: true,
      user_metadata: metadata,
    });
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL,
      password,
      email_confirm: true,
      user_metadata: metadata,
    });
    if (error || !data.user) throw new Error(error?.message ?? "Could not create the reviewer.");
    userId = data.user.id;
  }

  const { error: profileError } = await admin
    .from("profiles")
    .update({
      email: EMAIL,
      username: USERNAME,
      full_name: FULL_NAME,
      job_title: JOB_TITLE,
      home_agency_id: AGENCY_ID,
      platform_admin: false,
      active: true,
      must_change_password: false,
    })
    .eq("id", userId);
  if (profileError) throw new Error(profileError.message);

  const { data: membership, error: membershipError } = await admin
    .from("memberships")
    .select("id")
    .eq("user_id", userId)
    .eq("agency_id", AGENCY_ID)
    .maybeSingle();
  if (membershipError) throw new Error(membershipError.message);
  if (!membership) {
    const { error } = await admin.from("memberships").insert({
      agency_id: AGENCY_ID,
      user_id: userId,
      role: "administrator",
      role_key: "administrator",
      site_id: null,
      expires_on: null,
    });
    if (error) throw new Error(error.message);
  }

  console.log(
    `Reviewer ready. Provider code: ${DEMO_AGENCY_CODE} · Username: ${USERNAME} · Password: the one you set in APP_REVIEW_PASSWORD.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
