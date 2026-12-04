/** Agency Settings: expandable sections, each labelled with whose setting it is. */
import type { ReactNode } from "react";
import Disclosure from "../../components/Disclosure";
import { PageHeading } from "../../components";
import type { SessionUser } from "../../data/types";
import { settingsSections, type SettingsSectionId } from "./settingsSections";
import "./settings.css";

export default function AgencySettings({
  session,
  content,
  footer,
}: {
  session: SessionUser;
  content: Partial<Record<SettingsSectionId, ReactNode>>;
  footer?: ReactNode;
}) {
  const sections = settingsSections(session);
  return (
    <>
      <PageHeading title="Settings" description={session.agencyName} />
      <div className="agency-settings">
        <nav className="settings-jump" aria-label="Settings sections">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                const target = document.getElementById(`settings-${s.id}`);
                const trigger = target?.querySelector<HTMLButtonElement>(".disclosure-trigger");
                if (trigger?.getAttribute("aria-expanded") === "false") trigger.click();
                target?.scrollIntoView({ block: "start" });
                trigger?.focus({ preventScroll: true });
              }}
            >
              {s.title}
            </button>
          ))}
        </nav>
        {sections.map((s) => (
          <section key={s.id} id={`settings-${s.id}`} className="panel settings-section" aria-label={s.title}>
            <Disclosure label={s.title} summary={s.scope} defaultOpen={s.id !== "rules"}>
              <p className="settings-hint">{s.hint}</p>
              {content[s.id]}
            </Disclosure>
          </section>
        ))}
        {footer}
      </div>
    </>
  );
}
