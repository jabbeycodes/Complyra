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
 * The fictional Evergreen demo credentials printed on the sign-in screen are
 * for the website only. Store builds must not show a shared password on the
 * login screen (docs/mobile.md). App Review gets its own demo account in the
 * App Review Information notes instead (docs/app-store.md).
 */
export function showsDemoAccess(native = isNativeApp()) {
  return !native;
}
