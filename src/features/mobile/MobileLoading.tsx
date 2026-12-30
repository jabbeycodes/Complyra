import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { ComplyRerMark } from "../../brand/ComplyrerBrand";
import BrandLoader from "../../components/BrandLoader";
import { routeHash } from "../../navigation/routes";
import { bellUnread, type UnreadState } from "../notifications/notify";
import "./mobile.css";

const NOTICES_HASH = routeHash({ page: "Overview", shellView: "notifications" });

/**
 * T622: the phone while its workspace loads. The bell used to vanish with
 * the rest of the header; it now stays, with the last count this device
 * settled on. Tapping it sets the notices address, which the shell opens
 * as soon as it is ready.
 */
export default function MobileLoading({
  agencyName,
  unread,
  unreadState = "ready",
}: {
  agencyName: string;
  unread: number;
  unreadState?: UnreadState;
}) {
  const bell = bellUnread(unread, unreadState, "Notifications");
  const [opening, setOpening] = useState(() => window.location.hash === NOTICES_HASH);
  useEffect(() => {
    const sync = () => setOpening(window.location.hash === NOTICES_HASH);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return (
    <div className="msh-shell">
      <header className="msh-header">
        <div className="msh-brand">
          <span className="msh-brand-platform">
            <ComplyRerMark size={20} />
          </span>
          <span className="msh-brand-agency">{agencyName}</span>
        </div>
        <div className="msh-header-actions">
          <a
            className="msh-bell"
            href={NOTICES_HASH}
            aria-label={bell.label}
          >
            <Bell size={21} aria-hidden="true" />
            {bell.badge && (
              <span className={`msh-bell-badge${bell.known ? "" : " is-unknown"}`} aria-hidden="true">
                {bell.badge}
              </span>
            )}
          </a>
        </div>
      </header>
      <main className="msh-main">
        <BrandLoader
          variant="compact"
          status={opening ? "Opening your notifications…" : "Loading workspace…"}
        />
      </main>
    </div>
  );
}
