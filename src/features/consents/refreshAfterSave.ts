import { showToast } from "../../components/AppToast";

/**
 * Reload the app after a consent change is saved, so Overview scores and
 * chart readiness are current. The change itself is safe: a reload that fails
 * is said as what it is, never as a failed save.
 */
export function refreshAfterSave(refresh: () => Promise<void>) {
  void refresh().catch(() =>
    showToast("Saved. Other pages may show the old status until you reload.", { variant: "info", duration: 10_000 }),
  );
}
