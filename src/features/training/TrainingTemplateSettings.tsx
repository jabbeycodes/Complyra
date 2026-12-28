/**
 * Settings → Compliance: the agency's in-home training checklist template.
 * Policy references, the agency's own wording per item, and the
 * acknowledgment statement staff sign. Every save is a new version; lines
 * already assigned and sheets already signed keep the wording they were made
 * under, so editing never rewrites signed history.
 */
import { agencyDay } from "../../data/agencyDay";
import { useEffect, useState } from "react";
import Disclosure from "../../components/Disclosure";
import "./inHomeSheet.css";
import { useData } from "../../data/DataProvider";
import type { SessionUser, TrainingTemplateSettings as Template } from "../../data/types";
import {
  IN_HOME_SECTIONS,
  POLICY_KEYS,
  normalizeTemplateInput,
  templateTopics,
} from "./inHomeTemplate";

export function canEditTrainingTemplate(session: SessionUser | null): boolean {
  return !!session && (session.roleKey === "administrator" || session.roleKey === "compliance_admin");
}

export default function TrainingTemplateSettings({ onSaved }: { onSaved: (message: string) => void }) {
  const { api, session } = useData();
  const [template, setTemplate] = useState<Template | null>(null);
  const [versions, setVersions] = useState<Template[]>([]);
  const [policyRefs, setPolicyRefs] = useState<Record<string, string>>({});
  const [itemWording, setItemWording] = useState<Record<string, string>>({});
  const [ack, setAck] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const editable = canEditTrainingTemplate(session);

  async function load() {
    try {
      const [current, history] = await Promise.all([
        api.getTrainingTemplate(),
        api.listTrainingTemplateVersions().catch(() => [] as Template[]),
      ]);
      setTemplate(current);
      setVersions(history);
      setPolicyRefs(current.policyRefs);
      setItemWording(current.itemWording);
      setAck(current.acknowledgmentText);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  if (!template) {
    return <p className="muted">{error || "Loading the training checklist template…"}</p>;
  }

  const topics = templateTopics();

  return (
    <div className="settings-row" style={{ display: "block" }}>
      <strong>In-home training checklist</strong>
      <small style={{ display: "block" }}>
        Version {template.version}
        {template.savedAt ? ` · saved ${agencyDay(template.savedAt)} by ${template.savedByName ?? "an admin"}` : " · Complyrer's built-in wording"}
        . Changes apply to newly assigned items; signed sheets keep their wording.
      </small>
      {error && <p className="form-error">{error}</p>}
      <form
        className="training-template-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          let input;
          try {
            input = normalizeTemplateInput({ policyRefs, itemWording, acknowledgmentText: ack });
          } catch (err) {
            setError((err as Error).message);
            return;
          }
          setBusy(true);
          try {
            const saved = await api.saveTrainingTemplate(input);
            onSaved(`Training checklist template saved as version ${saved.version}.`);
            await load();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={!editable || busy}>
          <legend>Policy references</legend>
          {POLICY_KEYS.map((row) => (
            <label key={row.key}>
              {row.label}
              <input
                value={policyRefs[row.key] ?? ""}
                maxLength={40}
                placeholder="Your policy number, e.g. HR-110"
                onChange={(e) => setPolicyRefs({ ...policyRefs, [row.key]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
        <label>
          Acknowledgment statement staff sign
          <textarea
            value={ack}
            disabled={!editable || busy}
            maxLength={1000}
            rows={3}
            onChange={(e) => setAck(e.target.value)}
          />
        </label>
        <Disclosure label="Item wording" summary={`${Object.keys(itemWording).filter((k) => itemWording[k]?.trim()).length} customized`}>
          <p className="muted">Leave an item blank to keep Complyrer's wording. Use [Individual] where the person's name goes.</p>
          {IN_HOME_SECTIONS.map(({ section, label }) => (
            <fieldset key={section} disabled={!editable || busy}>
              <legend>
                {section}. {label}
              </legend>
              {topics
                .filter((topic) => topic.section === section)
                .map((topic) => (
                  <label key={topic.id}>
                    <small className="muted">{topic.title}</small>
                    <input
                      value={itemWording[topic.id] ?? ""}
                      maxLength={200}
                      placeholder="Agency wording (optional)"
                      onChange={(e) => setItemWording({ ...itemWording, [topic.id]: e.target.value })}
                    />
                  </label>
                ))}
            </fieldset>
          ))}
        </Disclosure>
        {editable ? (
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? "Saving…" : "Save as new version"}
          </button>
        ) : (
          <p className="muted">Only an administrator or compliance admin can change the template.</p>
        )}
      </form>
      {versions.length > 0 && (
        <Disclosure label="Version history" summary={`${versions.length} saved`}>
          <ul>
            {versions.map((row) => (
              <li key={row.version}>
                Version {row.version} · {row.savedAt?.slice(0, 10) ?? "—"} · {row.savedByName ?? "—"}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}
