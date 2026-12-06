import { isNativeApp } from "./native";
import { inactivityPhase } from "../security/inactivity";

export const LAST_ACTIVITY_KEY = "complyrer.lastActivity";

/** Automatic logoff also holds across closing the app: the in-page timer dies with it. */
export function expireStaleSession(storage: Storage, now: number) {
  const at = Number(storage.getItem(LAST_ACTIVITY_KEY) ?? NaN);
  if (Number.isFinite(at) && at <= now && inactivityPhase(at, now) !== "expired") return;
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "");
  for (const key of keys) if (/^sb-.*-auth-token/.test(key)) storage.removeItem(key);
  storage.removeItem(LAST_ACTIVITY_KEY);
}

export function onHardwareBack(
  state: { dialogOpen: boolean; canGoBack: boolean },
  act: { closeDialog(): void; back(): void; leave(): void },
) {
  if (state.dialogOpen) act.closeDialog();
  else if (state.canGoBack) act.back();
  else act.leave();
}

/** Phone-app wiring. Does nothing on the website. Call before React starts. */
export function startNativeShell() {
  if (!isNativeApp()) return;
  expireStaleSession(window.localStorage, Date.now());
  void wire();
}

async function wire() {
  const [{ App }, { registerPlugin }, { capacitorFiles }] = await Promise.all([
    import("@capacitor/app"),
    import("@capacitor/core"),
    import("./nativeFiles"),
  ]);
  await App.addListener("backButton", ({ canGoBack }) =>
    onHardwareBack(
      { dialogOpen: Boolean(document.querySelector("[role=dialog],[role=alertdialog]")), canGoBack },
      {
        closeDialog: () =>
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
          ),
        back: () => window.history.back(),
        leave: () => void App.minimizeApp(),
      },
    ),
  );
  // Web views have no window.print; the native project provides the system print dialog.
  const printer = registerPlugin<{ print(): Promise<void> }>("PagePrinter");
  window.print = () => {
    window.dispatchEvent(new Event("beforeprint"));
    void printer.print().finally(() => window.dispatchEvent(new Event("afterprint")));
  };
  void (await capacitorFiles()).clear();
}
