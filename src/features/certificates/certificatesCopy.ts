/**
 * certificatesCopy.ts — seat-aware copy for the Certificates page.
 *
 * BINDER-INTEGRITY item 4: the page told every seat it could "view and
 * manage" certificates, including the Admin seat, which (by the D8 ruling)
 * does not hold certificates.manage and has no Add / Edit / Delete control.
 * The permission model is unchanged; the copy now states only what the
 * viewing seat can do.
 */
export function certificatesByStaffCopy(canManage: boolean): string {
  return canManage
    ? "Select a team member to view and manage their certificates."
    : "Select a team member to view their certificates. Certificate managers add and update them.";
}
