/**
 * T822: set when a session ends in this tab, cleared by the next sign-in.
 * While it is set, addresses that Back or Forward returns to belong to the
 * person who left. It lives in sessionStorage, so a reload of the sign-in
 * page keeps it.
 */
const LEFT_BEHIND_KEY = "complyrer.addressesLeftBehind";

export function markLeftBehind(left: boolean): void {
  try {
    if (left) window.sessionStorage.setItem(LEFT_BEHIND_KEY, "1");
    else window.sessionStorage.removeItem(LEFT_BEHIND_KEY);
  } catch {
    // Storage unavailable: addresses are read as before.
  }
}

export function leftBehind(): boolean {
  try {
    return window.sessionStorage.getItem(LEFT_BEHIND_KEY) === "1";
  } catch {
    return false;
  }
}
