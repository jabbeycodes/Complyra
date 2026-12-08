/**
 * RoleDashboardPage — the role dashboard as its OWN page (founder
 * redesign, 2026-12-07: "the old overview page shouldn't have gone — the
 * dashboard should be a separate page"). The Overview stays the home;
 * this page is a separate destination for the roles that have a
 * dashboard (roleDashboardKind).
 */
import { useData } from "../../data/DataProvider";
import { roleDashboardKind } from "../../data/dashboard";
import HouseManagerHome from "../roleHome/HouseManagerHome";
import NurseHome from "../roleHome/NurseHome";
import "./dashboards.css";

export interface RoleDashboardProps {
  /** The viewer's visible sites (sitesVisibleTo). */
  sites: { id: string; name: string; program?: string; manager?: string }[];
  onNavigate: (page: string) => void;
  onOpenHouse: (siteId: string) => void;
  onOpenPerson: (name: string, section?: string) => void;
}

export default function RoleDashboardPage({ sites, onNavigate, onOpenHouse, onOpenPerson }: RoleDashboardProps) {
  const { session } = useData();
  const kind = roleDashboardKind(session);
  if (!kind) return null;
  const openHouses = (houses: { id: string }[]) => {
    if (houses.length === 1) onOpenHouse(houses[0].id);
    else onNavigate("Sites & programs");
  };
  return (
    <div className="role-dashboard">
      <div className="dashboard-heading">
        <div className="heading-row">
          <h1>Dashboard</h1>
        </div>
        <p className="role-dashboard-lede">
          {kind === "nurse"
            ? "The clinical picture across your sites. Every tile opens the page where the work lives."
            : "Everything under your houses at a glance. Every tile opens the page where the work lives."}
        </p>
      </div>
      <HouseManagerHome sites={sites} onNavigate={onNavigate} onOpenHouses={openHouses} />
      <NurseHome sites={sites} onNavigate={onNavigate} onOpenHouses={openHouses} onOpenPerson={onOpenPerson} />
    </div>
  );
}
