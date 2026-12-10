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

/** Where the app lives on the web. The phone app itself runs on a local address. */
const PUBLIC_APP_ORIGIN = "https://secure.complyrer.com";

/** Origin for links other people open: signing links, kiosk links. */
export function publicAppOrigin() {
  return isNativeApp() ? PUBLIC_APP_ORIGIN : window.location.origin;
}

/** Open a web link: the in-app browser on phones, a new tab on the website. */
export async function openExternal(url: string) {
  if (!isNativeApp()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { Browser } = await import("@capacitor/browser");
  await Browser.open({ url });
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
