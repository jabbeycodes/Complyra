import { Building2 } from "lucide-react";
import { LOGIN_SETUP_ENTRY } from "./loginLinks";

/**
 * "New to ComplyRer? Set up your agency" — sits under the sign-in form so the
 * fields and the Sign in button stay first. A real link (it navigates), styled
 * as the outlined secondary pill so it is a full-size tap target.
 */
export default function LoginSetupEntry() {
  return (
    <p className="login-setup">
      <span>{LOGIN_SETUP_ENTRY.prompt}</span>
      <a className="button full login-outline" href={LOGIN_SETUP_ENTRY.href}>
        <Building2 size={20} strokeWidth={2} aria-hidden="true" />
        {LOGIN_SETUP_ENTRY.label}
      </a>
    </p>
  );
}
