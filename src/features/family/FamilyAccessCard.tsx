/**
 * PHASE 8 — Family access on the Individual chart (administrator / house
 * manager only). Staff record the relationship, hand the person a one-time
 * link, and can change the relationship or end access. Every action is
 * audit-stamped by the server; the server also re-checks who may do it.
 */
import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, UserPlus } from "lucide-react";
import { formatDateLong } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  FAMILY_ACCESS_STATUS_LABELS,
  RELATIONSHIP_KINDS,
  RELATIONSHIP_LABELS,
  canManageFamilyAccess,
  familyAccessStatus,
  familyActivationUrl,
  type FamilyAccessGrant,
  type FamilyAccessLink,
  type RelationshipKind,
} from "../../data/familyAccess";
import "./family.css";

const EMPTY = { personName: "", relationshipKind: "legal_guardian" as RelationshipKind, username: "" };

function LinkPanel({ link, personName, onDone }: { link: FamilyAccessLink; personName: string; onDone: () => void }) {
  const url = familyActivationUrl(link.token);
  const [copied, setCopied] = useState(false);
  return (
    <div className="family-link-panel" role="status">
      <p>
        <strong>Give this link to {personName}.</strong> It works once and expires in 7 days. It is
        shown only now — if it is lost, make a new link.
      </p>
      <label>
        One-time link
        <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      </label>
      <p>
        After they choose a password they sign in with provider code <strong>{link.agencyCode}</strong> and
        username <strong>{link.username}</strong>.
      </p>
      <div className="family-row-actions">
        <button
          type="button"
          className="button"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => {});
          }}
        >
          <Copy size={16} /> {copied ? "Copied" : "Copy link"}
        </button>
        <button type="button" className="button" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}

export default function FamilyAccessCard({ individualId, personName }: { individualId: string; personName: string }) {
  const { api, session } = useData();
  const allowed = canManageFamilyAccess(session);
  const [grants, setGrants] = useState<FamilyAccessGrant[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(EMPTY);
  const [link, setLink] = useState<{ link: FamilyAccessLink; personName: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; personName: string; relationshipKind: RelationshipKind } | null>(null);
  const [ending, setEnding] = useState<{ id: string; reason: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      setGrants(await api.listFamilyAccess(individualId));
    } catch (failure) {
      setGrants([]);
      setError(failure instanceof Error ? failure.message : "Could not load family access.");
    }
  }, [api, individualId]);

  useEffect(() => {
    if (allowed) void reload();
  }, [allowed, reload]);

  if (!allowed) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="chart-widget family-access-card" id="chart-family-access" aria-labelledby="family-access-heading">
      <div className="chart-widget-head">
        <h2 id="family-access-heading">Family access</h2>
        {!adding && !link && (
          <button type="button" className="button" onClick={() => { setAdding(true); setDraft(EMPTY); }}>
            <UserPlus size={16} /> Give family access
          </button>
        )}
      </div>
      <p className="quiet-note">
        A guardian, family member, or {personName} themself can read {personName}’s profile, goals,
        upcoming appointments and medicines. They cannot change anything or see anything else.
      </p>
      {error && <p role="alert">{error}</p>}

      {link && (
        <LinkPanel link={link.link} personName={link.personName} onDone={() => setLink(null)} />
      )}

      {adding && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const issued = await api.grantFamilyAccess({ individualId, ...draft });
              setLink({ link: issued, personName: draft.personName.trim() });
              setAdding(false);
              setDraft(EMPTY);
            });
          }}
        >
          <label>
            Their name
            <input required maxLength={200} value={draft.personName}
              onChange={(event) => setDraft({ ...draft, personName: event.target.value })} />
          </label>
          <label>
            Relationship to {personName}
            <select value={draft.relationshipKind}
              onChange={(event) => setDraft({ ...draft, relationshipKind: event.target.value as RelationshipKind })}>
              {RELATIONSHIP_KINDS.map((kind) => <option key={kind} value={kind}>{RELATIONSHIP_LABELS[kind]}</option>)}
            </select>
          </label>
          <label>
            Username they will sign in with
            <input required minLength={3} maxLength={40} pattern="[A-Za-z0-9.]{3,40}" autoComplete="off"
              value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} />
          </label>
          <div className="family-row-actions">
            <button type="submit" className="button primary" disabled={busy}>Give access</button>
            <button type="button" className="button" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </form>
      )}

      {grants === null ? (
        <p className="quiet-note">Loading…</p>
      ) : grants.length === 0 ? (
        <p className="quiet-note">No one has family access yet.</p>
      ) : (
        <ul className="family-grants">
          {grants.map((grant) => {
            const status = familyAccessStatus(grant);
            return (
              <li key={grant.id} className={status === "ended" ? "family-grant ended" : "family-grant"}>
                <div className="family-grant-head">
                  <strong>{grant.personName}</strong>
                  <span>{RELATIONSHIP_LABELS[grant.relationshipKind]}</span>
                  <span className={`family-grant-status ${status}`}>{FAMILY_ACCESS_STATUS_LABELS[status]}</span>
                </div>
                <p className="quiet-note">
                  Username {grant.username} · given by {grant.grantedByName || "staff"} on {formatDateLong(grant.grantedAt)}
                  {grant.revokedAt
                    ? ` · ended by ${grant.revokedByName || "staff"} on ${formatDateLong(grant.revokedAt)}${grant.revokeReason ? ` (${grant.revokeReason})` : ""}`
                    : ""}
                </p>

                {editing?.id === grant.id ? (
                  <form className="stack" onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      await api.updateFamilyAccess(grant.id, { personName: editing.personName, relationshipKind: editing.relationshipKind });
                      setEditing(null);
                    });
                  }}>
                    <label>
                      Their name
                      <input required maxLength={200} value={editing.personName}
                        onChange={(event) => setEditing({ ...editing, personName: event.target.value })} />
                    </label>
                    <label>
                      Relationship
                      <select value={editing.relationshipKind}
                        onChange={(event) => setEditing({ ...editing, relationshipKind: event.target.value as RelationshipKind })}>
                        {RELATIONSHIP_KINDS.map((kind) => <option key={kind} value={kind}>{RELATIONSHIP_LABELS[kind]}</option>)}
                      </select>
                    </label>
                    <div className="family-row-actions">
                      <button type="submit" className="button primary" disabled={busy}>Save</button>
                      <button type="button" className="button" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </form>
                ) : ending?.id === grant.id ? (
                  <form className="stack" onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      await api.revokeFamilyAccess(grant.id, ending.reason);
                      setEnding(null);
                    });
                  }}>
                    <label>
                      Why is access ending? (optional)
                      <input maxLength={500} value={ending.reason}
                        onChange={(event) => setEnding({ ...ending, reason: event.target.value })} />
                    </label>
                    <p className="quiet-note">{grant.personName} will be signed out right away and cannot sign in again.</p>
                    <div className="family-row-actions">
                      <button type="submit" className="button danger" disabled={busy}>End access</button>
                      <button type="button" className="button" onClick={() => setEnding(null)}>Keep access</button>
                    </div>
                  </form>
                ) : status !== "ended" ? (
                  <div className="family-row-actions">
                    <button type="button" className="button" disabled={busy}
                      onClick={() => setEditing({ id: grant.id, personName: grant.personName, relationshipKind: grant.relationshipKind })}>
                      Change relationship
                    </button>
                    {(status === "waiting" || status === "link_expired") && (
                      <button type="button" className="button" disabled={busy}
                        onClick={() => void run(async () => {
                          const issued = await api.renewFamilyAccessLink(grant.id);
                          setLink({ link: issued, personName: grant.personName });
                        })}>
                        <KeyRound size={16} /> New link
                      </button>
                    )}
                    <button type="button" className="button" disabled={busy}
                      onClick={() => setEnding({ id: grant.id, reason: "" })}>
                      End access
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
