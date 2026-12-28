import { employeeActivationToken } from "./features/candidates/activation";
import { candidateIntakeToken, isCandidateIntakeHash } from "./features/candidates/intake";
import { coverSheetToken } from "./features/coverSheet/coverSheet";
import { familyActivationRoute } from "./data/familyAccess";

/**
 * The token-addressed pages that render outside the signed-in workspace,
 * whatever the session. This is the one list: main.tsx renders from it and
 * the router test checks every entry against isStandaloneHash.
 *
 * Family and candidate links belong to their own page even when the token is
 * missing or cut short. Those pages explain the broken link; falling through
 * would show staff sign-in, or Overview to someone signed in (T13). A
 * candidate route's token is "" when the link carried no whole token.
 */
export type PublicRoute = { kind: "family" | "activation" | "candidate" | "cover"; token: string };

export function publicRoute(hash: string): PublicRoute | null {
  const family = familyActivationRoute(hash);
  if (family) return { kind: "family", token: family.token };
  const activation = employeeActivationToken(hash);
  if (activation) return { kind: "activation", token: activation };
  if (isCandidateIntakeHash(hash)) return { kind: "candidate", token: candidateIntakeToken(hash) ?? "" };
  const cover = coverSheetToken(hash);
  if (cover) return { kind: "cover", token: cover };
  return null;
}
