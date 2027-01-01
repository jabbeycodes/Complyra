import { Building2, LayoutGrid, Settings, ShieldCheck } from "lucide-react";
import { OPERATOR_TABS, operatorTab } from "./operatorNav";
import "../mobile/mobile.css";
import "./operator.css";

const ICONS = { Platform: ShieldCheck, Agencies: Building2, Settings, More: LayoutGrid };

/** The phone bar for the platform owner, on the same pill agency staff use. */
export default function OperatorBottomNav({
  page,
  onNavigate,
  onMore,
}: {
  page: string;
  onNavigate: (page: string) => void;
  onMore: () => void;
}) {
  const active = operatorTab(page);
  return (
    <>
    {/* As on the agency bar (T747): paper behind it, so the page ends above it. */}
    <div className="msh-bottomnav-dock" aria-hidden="true" />
    <nav className="msh-bottomnav op-bottomnav" aria-label="Mobile">
      {OPERATOR_TABS.map((tab) => {
        const Icon = ICONS[tab];
        return (
          <button
            key={tab}
            type="button"
            className={`msh-nav-item${active === tab ? " active" : ""}`}
            aria-current={active === tab ? "page" : undefined}
            onClick={() => (tab === "More" ? onMore() : onNavigate(tab))}
          >
            <span className="msh-nav-icon"><Icon size={22} aria-hidden /></span>
            <span className="msh-nav-label">{tab}</span>
          </button>
        );
      })}
    </nav>
    </>
  );
}
