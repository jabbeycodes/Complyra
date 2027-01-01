/**
 * Canonical program-site location for UI and generated documents.
 *
 * Source of truth is the SiteRecord: name (title) + street (`address`) +
 * city / zip, with agency `stateCode`. Individual `profile.address` is the
 * person/visit default and is never used for home/program location on print.
 *
 * Display line is `street, city, ST zip`. Empty parts are omitted so a
 * missing zip never prints "undefined".
 */
import { US_STATES } from "./usStates";

export type SiteAddressParts = {
  name?: string | null;
  /** Street line stored on `sites.address`. */
  address?: string | null;
  city?: string | null;
  county?: string | null;
  zip?: string | null;
  stateCode?: string | null;
};

export function cleanAddressPart(value?: string | null): string {
  if (value == null) return "";
  const text = String(value).trim();
  if (!text || text.toLowerCase() === "undefined" || text.toLowerCase() === "null") {
    return "";
  }
  return text;
}

function fold(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Two-letter state from an agency code like EVERGREEN-MO. */
export function agencyStateCode(
  agency?: { stateCode?: string | null } | null,
  agencyCode?: string | null,
): string {
  const fromAgency = cleanAddressPart(agency?.stateCode).toUpperCase();
  if (fromAgency) return fromAgency;
  const match = cleanAddressPart(agencyCode).match(/-([A-Za-z]{2})$/);
  return match ? match[1].toUpperCase() : "";
}

export function siteHasLocality(parts: SiteAddressParts): boolean {
  return Boolean(
    cleanAddressPart(parts.city) ||
      cleanAddressPart(parts.zip) ||
      cleanAddressPart(parts.stateCode),
  );
}

/** City, state and zip that were typed into the street line, taken off its end. */
const TYPED_ZIP = /[\s,]+(\d{5}(?:-\d{4})?)$/;
function splitTypedLocality(line: string, city: string): { street: string; state: string; zip: string; otherPlace: boolean } {
  const zip = line.match(TYPED_ZIP)?.[1] ?? "";
  let street = zip ? line.replace(TYPED_ZIP, "") : line;
  const named = US_STATES.find((row) => new RegExp(`[\\s,]${row.code}$|[\\s,]${row.name}$`, "i").test(street));
  // "Missouri Ave" and "100 Columbia" are streets: a state needs a comma, a zip or the city beside it.
  const beforeState = named ? street.replace(new RegExp(`[\\s,]+(?:${named.code}|${named.name})$`, "i"), "") : street;
  const endsWithCity = (text: string) => fold(text).endsWith(fold(city)) && /[\s,]$/.test(text.slice(0, text.length - city.length));
  if (named && endsWithCity(beforeState)) {
    return { street: beforeState.slice(0, -city.length).replace(/[\s,]+$/, ""), state: named.code, zip, otherPlace: false };
  }
  if (named && zip) return { street: line, state: "", zip: "", otherPlace: true };
  if (endsWithCity(street) && (zip || /,\s*$/.test(street.slice(0, -city.length)))) {
    street = street.slice(0, -city.length).replace(/[\s,]+$/, "");
  }
  return { street, state: "", zip, otherPlace: false };
}

/** Quiet complete line: street, city, ST zip. */
export function formatSiteAddressLine(parts: SiteAddressParts): string {
  let street = cleanAddressPart(parts.address);
  let city = cleanAddressPart(parts.city);
  let state = cleanAddressPart(parts.stateCode).toUpperCase();
  let zip = cleanAddressPart(parts.zip);
  // Empty-states journey (2026-12-21, "MO, MO"): the agency state alone is
  // not an address. A home with no street, city or zip prints nothing, so
  // its empty address reads as empty instead of a bare (or doubled) state.
  if (!street && !city && !zip) return "";
  // A city field holding the state code is not a second place name.
  if (city && state && city.toUpperCase() === state) city = "";
  if (!street && !city && !zip) return "";
  // T706: the same city, state or zip typed into the street line and kept in
  // its own field is written once. If the two disagree, the typed line stands.
  if (street && city) {
    const typed = splitTypedLocality(street, city);
    if (typed.otherPlace || (typed.zip && zip && typed.zip.slice(0, 5) !== zip.slice(0, 5))) return street;
    street = typed.street;
    state = state || typed.state;
    zip = typed.zip.length > zip.length ? typed.zip : zip;
  }
  // A street line typed in full ("…, Columbia, MO 65201") already carries
  // the state (and maybe the zip): never append them a second time.
  if (state && !city) {
    const tail = street.match(/(?:^|[\s,])([A-Za-z]{2})(?:\s+(\d{5}(?:-\d{4})?))?\s*$/);
    if (tail && tail[1].toUpperCase() === state) {
      // The zip follows the state on the same line ("…, MO 65201").
      return zip && !tail[2] ? `${street} ${zip}` : street;
    }
  }
  const cityStateZip = [city, [state, zip].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return [street, cityStateZip].filter(Boolean).join(", ");
}

export function siteLocationFields(parts: SiteAddressParts): {
  name: string;
  address?: string;
} {
  const name = cleanAddressPart(parts.name);
  const street = cleanAddressPart(parts.address);
  const addressLine = formatSiteAddressLine(parts);
  if (!name && !addressLine) return { name: "" };
  if (!addressLine) return { name };
  if (!name) return { name: addressLine };
  const nameIsStreet = fold(name) === fold(street);
  const nameIsFull = fold(name) === fold(addressLine);
  // Name === street and nothing else on the address: one line (no stutter).
  if ((nameIsStreet || nameIsFull) && !siteHasLocality(parts)) {
    return { name };
  }
  // Name already is the full printed address.
  if (nameIsFull) return { name };
  return { name, address: addressLine };
}

/** Hero subtitle: empty when printing it would duplicate the title. */
export function siteHeroAddressLine(parts: SiteAddressParts): string {
  return siteLocationFields(parts).address ?? "";
}

export function siteLocationFrom(
  site: {
    name?: string | null;
    address?: string | null;
    city?: string | null;
    zip?: string | null;
  } | null | undefined,
  stateCode?: string | null,
): SiteAddressParts {
  return {
    name: site?.name ?? "Home",
    address: site?.address,
    city: site?.city,
    zip: site?.zip,
    stateCode,
  };
}
