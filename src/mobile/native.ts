type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
};

function capacitor(): CapacitorBridge | undefined {
  return (globalThis as { Capacitor?: CapacitorBridge }).Capacitor;
}

/** True only inside the iOS/Android shell. The website stays a normal browser. */
export function isNativeApp() {
  return Boolean(capacitor()?.isNativePlatform?.());
}

export function nativePlatform() {
  if (!isNativeApp()) return "web";
  return capacitor()?.getPlatform?.() ?? "web";
}

/**
 * Public marketing site. The legal pages (privacy, terms, security) live there,
 * not inside the app bundle, so the store apps must link to them absolutely.
 */
export const PUBLIC_SITE_ORIGIN = "https://complyrer.com";

/**
 * Link to a page on the public site. On the website the relative path keeps
 * working as it always has; inside the store app a relative path would resolve
 * against the bundled app (capacitor://localhost) and land back on the login
 * screen, so the absolute public URL is used instead.
 */
export function publicSiteUrl(path: string, native = isNativeApp()) {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return native ? `${PUBLIC_SITE_ORIGIN}${clean}` : clean;
}

/**
 * The fictional Evergreen demo (button and printed demo password) is for the
 * website only. Store builds must not show a shared password on the login
 * screen (docs/mobile.md). App Review gets its demo account in the review
 * notes instead (docs/app-store.md).
 */
export function showsDemoAccess(native = isNativeApp()) {
  return !native;
}
