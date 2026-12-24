/**
 * QA AUDITOR GRANT (founder spec, 2026-12-07): "the QA items are checked
 * by a user holding an auditor role that an administrator grants; the
 * auditor enters every house in the agency".
 *
 * Before this, the only route was assigning the whole Auditor ROLE, which
 * REPLACES the person's job role (a program manager who also audits would
 * stop being a program manager). This grant is additive and per person:
 *
 *  - It carries exactly one permission, qa.audit (mark items, finalize the
 *    audit, decide disputes). Nothing else is widened.
 *  - Only an administrator grants or revokes it (roles.manage holder with
 *    the administrator role). The grant row records who granted it and
 *    when; a revoke stamps who revoked it and when (soft revoke — history
 *    is kept).
 *  - Eligible people: program managers. Their role already reaches every
 *    house in the agency and already reads QA audits, so "enters every
 *    house" holds without widening anyone's site access. (Administrators
 *    and the Auditor role already hold qa.audit by template.)
 *
 * Storage: the existing per-person grant table (hr_staff_permission_grants
 * with permission_key 'qa.audit'); the database honours the grant in
 * private.has_permission and fences the rows to administrators
 * (migration 20261208160000_qa_auditor_grant.sql). Local mirror: the
 * memory store's qaAuditorGrants.
 */
import { hasPermission, type PermissionMap } from "./permissions";

export const QA_AUDITOR_PERMISSION = "qa.audit" as const;

/** Roles a QA-auditor grant may be given to. */
export const QA_AUDITOR_ELIGIBLE_ROLES: readonly string[] = ["program_manager"];

export interface QaAuditorGrant {
  id: string;
  agencyId: string;
  staffId: string;
  grantedBy: string | null;
  grantedAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

/** Only administrators grant or revoke QA auditing. */
export function canManageQaAuditorGrants(session: {
  roleKey?: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
} | null): boolean {
  return Boolean(session && session.roleKey === "administrator" && hasPermission(session, "roles.manage"));
}

/** Why this person cannot be given the grant, or null when they can. */
export function qaAuditorGrantProblem(targetRoleKey: string | null | undefined): string | null {
  if (targetRoleKey === "administrator" || targetRoleKey === "auditor") {
    return "This role already conducts QA audits.";
  }
  if (!targetRoleKey || !QA_AUDITOR_ELIGIBLE_ROLES.includes(targetRoleKey)) {
    return "QA auditing can be granted to program managers, whose access already covers every house.";
  }
  return null;
}

/** The active grant for a person, if any. */
export function activeQaAuditorGrant(
  grants: readonly QaAuditorGrant[],
  staffId: string,
): QaAuditorGrant | null {
  return grants.find((g) => g.staffId === staffId && g.revokedAt === null) ?? null;
}

/**
 * A session's effective permissions with an active grant applied. The
 * grant only ever ADDS qa.audit, and only for an eligible role.
 */
export function withQaAuditorGrant(
  permissions: PermissionMap,
  roleKey: string,
  hasActiveGrant: boolean,
): PermissionMap {
  if (!hasActiveGrant || qaAuditorGrantProblem(roleKey)) return permissions;
  return { ...permissions, [QA_AUDITOR_PERMISSION]: true };
}
