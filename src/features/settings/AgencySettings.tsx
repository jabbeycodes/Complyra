/** Agency Settings: expandable sections, each labelled with whose setting it is. */
import type { ReactNode } from "react";
import Disclosure from "../../components/Disclosure";
import { PageHeading } from "../../components";
import type { SessionUser } from "../../data/types";
import { readsAgencySettings, settingsSections, type SettingsSectionId } from "./settingsSections";
import "./settings.css";

export default function AgencySettings({
  session,
  content,
  footer,
  phone = false,
}: {
  session: SessionUser;
  content: Partial<Record<SettingsSectionId, ReactNode>>;
  footer?: ReactNode;
  /**
   * T661: the phone reads as one short list. Sections start closed with
   * "Your account" first, so the wrapping rows of jump buttons are not
   * needed: the closed headings are the index.
   */
  phone?: boolean;
}) {
  const sections = settingsSections(session, { phone });
  const only = sections.length === 1;
  return (
    <>
      <PageHeading title="Settings" description={session.agencyName} />
      <div className={`agency-settings${phone ? " phone" : ""}`}>
        {!phone && !only && <nav className="settings-jump" aria-label="Settings sections">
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
        </nav>}
        {sections.map((s) => (
          <section key={s.id} id={`settings-${s.id}`} className="panel settings-section" aria-label={s.title}>
            <Disclosure key={String(phone)} label={s.title} summary={s.scope} defaultOpen={only || (!phone && s.id !== "rules")}>
              <p className="settings-hint">{s.hint}</p>
              {content[s.id]}
            </Disclosure>
          </section>
        ))}
        {!readsAgencySettings(session) && (
          <p className="settings-hint">An administrator manages your agency’s settings.</p>
        )}
        {footer}
      </div>
    </>
  );
}
