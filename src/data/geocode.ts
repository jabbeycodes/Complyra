/**
 * D71: one address lookup result (supabase/functions/geocode-address, which
 * asks the free US Census Bureau geocoder — no paid key). The admin always
 * sees the pin and saves it themselves; nothing is pinned silently from the
 * screen.
 */
export interface GeocodeMatch {
  lat: number;
  lng: number;
  /** The address the geocoder matched, in its words (to compare by eye). */
  matchedAddress: string;
}
