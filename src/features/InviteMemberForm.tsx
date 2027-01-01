import { useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Copy } from "lucide-react";
import { selectText } from "../components/selectText";
import { useData } from "../data/DataProvider";
import { LocalApi } from "../data/localApi";
import { createSupabaseBrowserClient } from "../data";
import { grantableRoleTemplates } from "../data/permissions";
import { centralTodayIso } from "../data/menuRecords";
import { normalizeUsername, USERNAME_PATTERN } from "../data/types";
import { activationUrl, provisionEmployee, type ActivationInvitation } from "./candidates/activation";
import "./candidates/candidateIntake.css";
import { personLabel } from "../components/personLabel";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const toMinutes = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

export function InviteCreatedView({ link, emailSent, emailRequested, username, agencyCode }: {
  link: string; emailSent: boolean; emailRequested: boolean; username: string; agencyCode: string;
}) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const linkRef = useRef<HTMLElement>(null);
  // The whole address as wrapping text, like the other one-time links
  // (ShareLinkBox): a one-line field hid the end of the code, so a link read
  // off the screen was a dead link. Not clickable: it is for the new employee.
  return <div className="candidate-intake">
    <p>{emailSent ? "Activation invitation emailed." : emailRequested
      ? "Email delivery could not be confirmed. Share the activation link directly."
      : "Share this activation link securely. It expires in three days."}</p>
    <p>Provider code <strong>{agencyCode}</strong> · Username <strong>{username}</strong></p>
    <p className="candidate-share-label"><strong>Activation link</strong></p>
    <code className="candidate-share-url" ref={linkRef}>{link}</code>
    <button type="button" className="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(link);
        setCopy("copied");
      } catch {
        selectText(linkRef.current);
        setCopy("failed");
      }
    }}><Copy size={18} aria-hidden="true" /> Copy activation link</button>
    <p role="status" className="onetime-copy-status">
      {copy === "copied" && <><Check size={18} aria-hidden="true" /> Activation link copied.</>}
      {copy === "failed" && <><AlertCircle size={18} aria-hidden="true" /> This browser did not allow copying. The whole link is selected, so you can copy it yourself.</>}
    </p>
  </div>;
}

export type CreatedInvitation = ActivationInvitation & { username: string; emailRequested: boolean };

export default function InviteMemberForm({ onCreated, candidate }: {
  onCreated?: (invite: CreatedInvitation) => void;
  candidate?: { id: string; name?: string; email?: string; position?: string };
}) {
  const { workspace, refresh, session } = useData();
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const [role, setRole] = useState("dsp");
  const [employmentType, setEmploymentType] = useState("");
  const needsStandingPattern = Boolean(candidate) && employmentType !== "prn";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedInvitation | null>(null);

  if (!session) return <p>Sign in to invite an employee.</p>;
  if (created) return <InviteCreatedView link={activationUrl(created.token)} emailSent={created.emailSent}
    emailRequested={created.emailRequested} username={created.username} agencyCode={session.agencyCode} />;

  return <form className="candidate-intake" onSubmit={async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = normalizeUsername(String(form.get("username")));
    if (!USERNAME_PATTERN.test(username)) {
      setError("Username must be 3–40 characters: letters, numbers, or dots.");
      return;
    }
    const days = form.getAll("days").map(Number);
    if (needsStandingPattern && !days.length) { setError("Choose at least one scheduled day."); return; }
    const emailRequested = form.get("sendEmail") === "on";
    setBusy(true);
    setError("");
    try {
      const input = {
        username, roleKey: role, fullName: String(form.get("fullName") ?? ""),
        jobTitle: String(form.get("jobTitle") ?? ""), siteId: String(form.get("siteId") ?? "") || null,
        expiresOn: String(form.get("expiresOn") ?? "") || null,
      };
      const invite = client ? await provisionEmployee(client, {
        ...input, agencyId: session.agencyId, candidateId: candidate?.id,
        email: form.get("email"), supervisorId: form.get("supervisorId") || null,
        employmentType: employmentType || null, startDate: form.get("startDate"),
        shift: form.get("shift"), sendEmail: emailRequested, days,
        startMinute: needsStandingPattern ? toMinutes(String(form.get("shiftStart"))) : null,
        endMinute: needsStandingPattern ? toMinutes(String(form.get("shiftEnd"))) : null,
      }) : await new LocalApi().reserveDemoEmployee(input);
      const result = { ...invite, username, emailRequested };
      if (!candidate) setCreated(result);
      onCreated?.(result);
      await refresh().catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not invite the employee.");
    } finally {
      setBusy(false);
    }
  }}>
    <label>Full name <input name="fullName" defaultValue={candidate?.name} readOnly={Boolean(candidate?.name)} required /></label>
    <label>Contact email <input type="email" name="email" defaultValue={candidate?.email} required /></label>
    <label>Username <input name="username" autoComplete="off" required defaultValue={
      candidate?.name?.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 40)
    } /></label>
    <label>Role <select aria-label="Role" value={role} onChange={(event) => setRole(event.target.value)}>
      {grantableRoleTemplates(session.roleKey).map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}
    </select></label>
    <label>Job title <input name="jobTitle" defaultValue={candidate?.position} /></label>
    <label>Program site <select name="siteId" required={Boolean(candidate)} defaultValue="">
      <option value="">{candidate ? "Choose site" : "Agency-wide"}</option>
      {workspace?.sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
    </select></label>
    <label>Supervisor <select name="supervisorId" required={Boolean(candidate)} defaultValue="">
      <option value="">Choose supervisor</option>
      {workspace?.staff.map((staff) =>
        <option key={staff.id} value={staff.id}>{personLabel(staff, workspace.staff)}</option>)}
    </select></label>
    <label>Employment type <select name="employmentType" required={Boolean(candidate)} value={employmentType}
      onChange={(event) => setEmploymentType(event.target.value)}>
      <option value="">Choose employment type</option>
      <option value="full_time">Full time</option><option value="part_time">Part time</option>
      <option value="temporary">Temporary</option><option value="contract">Contract</option>
      <option value="prn">PRN (as needed)</option>
    </select></label>
    <label>Start date <input type="date" name="startDate" defaultValue={centralTodayIso()} required /></label>
    {role === "auditor" && <label>Access ends <input name="expiresOn" type="date" required /></label>}
    {needsStandingPattern && <fieldset>
      <legend>Standing assignment</legend>
      <label>Shift period <input name="shift" maxLength={80} placeholder="Day shift" required /></label>
      <label>Shift starts <input name="shiftStart" type="time" required /></label>
      <label>Shift ends <input name="shiftEnd" type="time" required /></label>
      <div className="candidate-intake-days">{weekdays.map((day, index) => <label className="candidate-intake-check" key={day}>
        <input type="checkbox" name="days" value={index} /> {day}
      </label>)}</div>
    </fieldset>}
    {client ? <label className="candidate-intake-check"><input name="sendEmail" type="checkbox" /> Email the activation invitation</label>
      : <p>Demo invitation links work in this browser.</p>}
    {error && <p role="alert">{error}</p>}
    <button className="button primary" disabled={busy}>{busy ? "Preparing invitation…" :
      candidate ? "Approve and create invitation" : "Create activation invitation"}</button>
  </form>;
}
