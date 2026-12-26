import { useState } from "react";
import { House, Search } from "lucide-react";

type Home = { id: string; name: string; program: string; address: string };

/**
 * The list of homes a person can open on the phone: "Select your home", and
 * each house-scoped screen when no home is picked yet. Searchable once it is long.
 */
export default function MobileHomePicker({
  sites,
  agencyName,
  currentId,
  onPick,
}: {
  sites: readonly Home[];
  agencyName: string;
  currentId: string | null;
  onPick: (siteId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = sites.filter(
    (site) => site.name.toLowerCase().includes(words) || agencyName.toLowerCase().includes(words),
  );

  return (
    <>
      {sites.length > 6 && (
        <label className="msh-search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search homes"
            aria-label="Search homes"
          />
        </label>
      )}
      <div className="msh-list">
        {shown.map((site) => (
          <button key={site.id} type="button" className="msh-row" onClick={() => onPick(site.id)}>
            <span className="msh-tile-icon" aria-hidden="true">
              <House size={22} />
            </span>
            <span className="msh-row-main">
              <strong>{site.name}</strong>
              <small>
                {agencyName} · {site.program}
              </small>
              <small>{site.address}</small>
            </span>
            {currentId === site.id && <span className="msh-current">Current home</span>}
          </button>
        ))}
        {shown.length === 0 && (
          <p className="msh-empty">
            {sites.length === 0
              ? "No home is linked to your account yet. Ask your administrator to add one."
              : "No homes match your search."}
          </p>
        )}
      </div>
    </>
  );
}
