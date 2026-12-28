import { isNativeApp } from "./native";
const LAST_ACTIVITY_KEY = "complyrer.lastActivity";

/** A missing or invalid timestamp on a restored session counts as expired. */
export function readLastActivity() {
  try {
    const time = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(time) && time <= Date.now() ? time : 0;
  } catch {
    return 0;
  }
}

export function writeLastActivity(time: number) {
  try {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(time));
  } catch {
    // In-memory timing continues when device storage is unavailable.
  }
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
      { dialogOpen: Boolean(document.querySelector("[role=dialog],[role=alertdialog],dialog[open]")), canGoBack },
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
