import { agencyDay } from "../../data/agencyDay";
import { useState } from "react";
import { Avatar, Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import { consentStatusFor } from "../../data/consents";
import {
  canEditIndividualPhoto,
  PHOTOGRAPH_CONSENT_TYPE,
  photoConsentGate,
  photoUpdateDue,
  type IndividualPhoto,
  type PhotographConsent,
} from "../../data/individualPhotos";
import { centralTodayIso } from "../../data/menuRecords";
import { useConsentRegister } from "../consents/useConsentRegister";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";
import PhotoEditor from "./PhotoEditor";

interface PhotoPerson {
  id: string;
  name: string;
  color?: string;
  photoUrl?: string | null;
  photoTakenOn?: string | null;
}

/** The chart's photo, with the control to add, change or remove it. */
export default function ProfilePhoto({ person }: { person: PhotoPerson }) {
  const { session } = useData();
  const rules = useOperatingRules(session);
  const [open, setOpen] = useState(false);
  const canEdit = Boolean(session && canEditIndividualPhoto(session.roleKey, rules.photoEditors));
  const due = photoUpdateDue(person.photoTakenOn, rules.photoRefreshMonths, centralTodayIso());
  return (
    <div className="profile-photo">
      <span className="profile-photo-image" role="img" aria-label={person.photoUrl ? `Photo of ${person.name}` : `No photo of ${person.name}`}>
        <Avatar name={person.name} color={person.color} src={person.photoUrl} />
      </span>
      {canEdit && due && <span className="profile-photo-due">Photo due for an update</span>}
      {canEdit && (
        <button type="button" className="button" onClick={() => setOpen(true)}>
          {person.photoUrl ? "Change photo" : "Add photo"}
        </button>
      )}
      {open && <PhotoDialog person={person} consentMode={rules.photoConsent} onClose={() => setOpen(false)} />}
    </div>
  );
}

function PhotoDialog({
  person,
  consentMode,
  onClose,
}: {
  person: PhotoPerson;
  consentMode: "off" | "reminder" | "required";
  onClose: () => void;
}) {
  const { api, refresh } = useData();
  const register = useConsentRegister();
  const today = centralTodayIso();
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [takenOn, setTakenOn] = useState(today);
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const [history, setHistory] = useState<IndividualPhoto[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  let consent: PhotographConsent = "unknown";
  if (register.kind === "ready") {
    const kind = consentStatusFor(register.register, person.id, PHOTOGRAPH_CONSENT_TYPE).kind;
    consent =
      kind === "declined" ? "declined" : kind === "current" || kind === "expiring" ? "given" : kind === "unknown" ? "unknown" : "missing";
  }
  const gate = photoConsentGate(consentMode, consent);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Photo of ${person.name}`} onClose={onClose}>
      <form
        className="setup-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (removing) {
            void act(async () => {
              const current = (await api.listIndividualPhotos(person.id)).find((row) => !row.endedAt);
              if (!current) throw new Error("This photo was already removed.");
              await api.removeIndividualPhoto(current.id, reason);
            });
          } else if (photo) {
            void act(() => api.addIndividualPhoto(person.id, photo, takenOn));
          }
        }}
      >
        {gate.message && !removing && <p className="quiet-note">{gate.message}</p>}
        {removing ? (
          <label className="form-label">
            Why is it being removed?
            <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required autoFocus />
          </label>
        ) : (
          gate.allowed && (
            <>
              <PhotoEditor onChange={setPhoto} disabled={busy} />
              <label className="form-label">
                Photo taken on
                <input type="date" value={takenOn} max={today} onChange={(event) => setTakenOn(event.target.value)} required />
              </label>
            </>
          )
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        {removing ? (
          <button className="button primary full" type="submit" disabled={busy || !reason.trim()}>
            {busy ? "Removing…" : "Remove photo"}
          </button>
        ) : (
          gate.allowed && (
            <button className="button primary full" type="submit" disabled={busy || !photo}>
              {busy ? "Saving…" : "Save photo"}
            </button>
          )
        )}
        {person.photoUrl && (
          <button type="button" className="button full" disabled={busy} onClick={() => setRemoving(!removing)}>
            {removing ? "Keep the photo" : "Remove photo"}
          </button>
        )}
        <details
          className="photo-history"
          onToggle={(event) => {
            if (!event.currentTarget.open || history) return;
            api
              .listIndividualPhotos(person.id)
              .then(setHistory)
              .catch((err: Error) => setError(err.message));
          }}
        >
          <summary>Photo history</summary>
          {history && history.length === 0 && <p className="quiet-note">No photos yet.</p>}
          <ul>
            {history?.map((row) => (
              <li key={row.id}>
                Taken {row.takenOn}, added by {row.uploadedByName || "a former member"}.{" "}
                {row.endedAt ? `${row.endReason} (${row.endedByName}, ${agencyDay(row.endedAt)}).` : "Current photo."}
              </li>
            ))}
          </ul>
        </details>
      </form>
    </Modal>
  );
}
