/**
 * Who acts as HR on someone's New Hire Binder: verifies and returns copies,
 * and asks for the identity ones (T779). certificates.manage (HR by default,
 * grantable) or the agency administrator and HR seats. Administrators do not
 * hold certificates.manage by default, and many agencies have nobody in the
 * HR seat. An auditor's view is read-only.
 *
 * The same rule in the database is private.acts_as_binder_hr.
 */
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";

export function actsAsBinderHr(session: SessionUser): boolean {
  return session.roleKey !== "auditor"
    && (hasPermission(session, "certificates.manage")
      || session.roleKey === "administrator"
      || session.roleKey === "hr");
}
