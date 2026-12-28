/**
 * D71 GPS clock-in: seed house pins from the addresses already on file.
 *
 * For every house with no pin whose address is parseable (street number +
 * street, and a city / state or ZIP), asks the free US Census Bureau
 * geocoder and — with --apply — stores the pin with pin_source 'geocoded'.
 * Houses that already have a pin are never touched; unparseable or unmatched
 * addresses are listed so an admin can set them on Settings → Homes ("Use my
 * current location" at the house, or type the numbers). Each write is
 * audited by the sites trigger (site.gps_pin_changed).
 *
 * Dry run by default. Requires SUPABASE_SERVICE_ROLE_KEY.
 *   npx tsx scripts/backfill-site-pins.ts            # list what would change
 *   npx tsx scripts/backfill-site-pins.ts --apply    # write the pins
 *   ... --agency <uuid>                              # one agency only
 */
import { createClient } from "@supabase/supabase-js";
import { geocodeAddress, isParseableAddress } from "../supabase/functions/_shared/censusGeocoder.ts";
import { formatSiteAddressLine } from "../src/data/siteAddress.ts";

const url =
  process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? "https://ynjthbdfuzkqrbvjuvwd.supabase.co";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const apply = process.argv.includes("--apply");
const agencyArg = process.argv.indexOf("--agency");
const agencyId = agencyArg > -1 ? process.argv[agencyArg + 1] : null;

async function main() {
  if (!key) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY.");
  const admin = createClient(url, key, { auth: { persistSession: false } });

  let q = admin.from("sites").select("id,name,address,agency_id,latitude").is("latitude", null);
  if (agencyId) q = q.eq("agency_id", agencyId);
  const { data: sites, error } = await q;
  if (error) throw new Error(`sites: ${error.message}`);

  const agencyIds = [...new Set((sites ?? []).map((s) => s.agency_id as string))];
  const { data: agencies } = await admin.from("agencies").select("id,state_code").in("id", agencyIds);
  const stateOf = new Map((agencies ?? []).map((a) => [a.id as string, (a.state_code as string | null) ?? ""]));
  const { data: facts } = await admin
    .from("site_facts")
    .select("site_id,facts")
    .in("site_id", (sites ?? []).map((s) => s.id as string));
  const factsOf = new Map((facts ?? []).map((f) => [f.site_id as string, (f.facts ?? {}) as Record<string, unknown>]));

  const summary = { pinned: 0, wouldPin: 0, unparseable: 0, noMatch: 0, failed: 0 };
  for (const site of sites ?? []) {
    const f = factsOf.get(site.id as string) ?? {};
    const line = formatSiteAddressLine({
      address: site.address as string,
      city: (f.city as string) ?? "",
      zip: (f.zip as string) ?? "",
      stateCode: stateOf.get(site.agency_id as string) ?? "",
    });
    if (!isParseableAddress(line)) {
      summary.unparseable++;
      console.log(`skip   ${site.name}: address not parseable ("${line}") — set the pin on Settings → Homes`);
      continue;
    }
    try {
      const match = await geocodeAddress(line, (u, init) => fetch(u, init));
      if (!match) {
        summary.noMatch++;
        console.log(`nomatch ${site.name}: "${line}" — set the pin on Settings → Homes`);
        continue;
      }
      if (!apply) {
        summary.wouldPin++;
        console.log(`would  ${site.name}: ${match.lat}, ${match.lng} (${match.matchedAddress})`);
        continue;
      }
      const { error: upErr } = await admin
        .from("sites")
        .update({ latitude: match.lat, longitude: match.lng, pin_source: "geocoded", pin_set_at: new Date().toISOString() })
        .eq("id", site.id)
        .is("latitude", null);
      if (upErr) throw new Error(upErr.message);
      summary.pinned++;
      console.log(`pinned ${site.name}: ${match.lat}, ${match.lng} (${match.matchedAddress})`);
    } catch (err) {
      summary.failed++;
      console.log(`failed ${site.name}: ${(err as Error).message}`);
    }
    // Be polite to a free public service.
    await new Promise((r) => setTimeout(r, 250));
  }
  console.log(apply ? "applied" : "dry run (add --apply to write)", summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
