import { employeeActivationToken } from "./features/candidates/activation";
import { candidateIntakeToken, isCandidateIntakeHash } from "./features/candidates/intake";
import { familyActivationToken } from "./data/familyAccess";

/**
 * Public, token-addressed pages that render outside the signed-in workspace,
 * whatever the session. A candidate link (application packet or document
 * request) always resolves to the public candidate page; when its token is
 * missing or truncated the page shows the dead-link message instead of the
 * staff sign-in page or Overview (T13).
 */
export type PublicRoute =
  | { kind: "family"; token: string }
  | { kind: "activation"; token: string }
  | { kind: "candidate"; token: string }
  | null;

export function publicRoute(hash: string): PublicRoute {
  const family = familyActivationToken(hash);
  if (family) return { kind: "family", token: family };
  const activation = employeeActivationToken(hash);
  if (activation) return { kind: "activation", token: activation };
  if (isCandidateIntakeHash(hash)) return { kind: "candidate", token: candidateIntakeToken(hash) ?? "" };
  return null;
}
