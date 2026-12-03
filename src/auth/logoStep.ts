import type { SessionUser } from "../data/types";

/**
 * Whether to offer the logo step: a new agency's own administrator, before
 * the first home exists and while no logo is set. An agency already running
 * is never interrupted; Settings stays the place to change a logo.
 */
export function needsLogoStep(
  session: Pick<SessionUser, "roleKey" | "platformAdmin" | "agencyStatus">,
  workspace: { branding: { logoUrl: string | null }; sites: readonly unknown[] },
) {
  return (
    session.roleKey === "administrator" &&
    !session.platformAdmin &&
    session.agencyStatus === "active" &&
    !workspace.branding.logoUrl &&
    workspace.sites.length === 0
  );
}

const key = (agencyId: string, userId: string) => `complyrer.logoStep.${agencyId}.${userId}`;

/** Skipping is remembered on this device. Blocked storage asks again. */
export function logoStepSkipped(agencyId: string, userId: string) {
  try {
    return window.localStorage.getItem(key(agencyId, userId)) === "1";
  } catch {
    return false;
  }
}

export function rememberLogoStepSkipped(agencyId: string, userId: string) {
  try {
    window.localStorage.setItem(key(agencyId, userId), "1");
  } catch {
    // Asked again next time.
  }
}
