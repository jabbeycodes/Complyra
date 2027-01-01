/**
 * PHASE 8 — the family view. What a guardian, a family member, or the person
 * themself sees after signing in: ONE person's record, read-only.
 *
 * Built for the least technical reader on the platform: plain words, big
 * type, ≥48px targets, one action on the whole page (Sign out). No messaging,
 * no uploads, and no write controls of any kind — not even disabled ones.
 * The data was already limited by the server (viewer_home); this screen only
 * lays it out.
 */
import { formatDateLong } from "../../components";
import { ComplyRerWordmark } from "../../brand/ComplyrerBrand";
import { RELATIONSHIP_LABELS, clockLabel, medicineTimesLabel, type ViewerHome } from "../../data/familyAccess";
import "./family.css";

function dayLabel(iso: string) {
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function Fact({ label, value }: { label: string; value: string }) {
  if (!value.trim()) return null;
  return (
    <div className="family-fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export default function FamilyView({ home, onSignOut }: { home: ViewerHome; onSignOut: () => void }) {
  const { profile, programs, appointments, medications } = home;
  const name = profile.preferredName.trim() || profile.fullName;
  const self = home.viewer.relationshipKind === "self";
  const agency = home.agencyName || "the agency";
  return (
    <div className="family-view">
      <header className="family-band">
        <div className="family-band-inner">
          <ComplyRerWordmark size={28} />
          <button type="button" className="family-signout" onClick={onSignOut}>
            Sign out
          </button>
        </div>
        <div className="family-band-inner family-greeting">
          <p className="family-hello">Hello, {home.viewer.name}</p>
          <h1>{self ? "Your record" : `${name}’s record`}</h1>
          <p className="family-who">
            You are signed in as {RELATIONSHIP_LABELS[home.viewer.relationshipKind].toLowerCase()}.
            {" "}This page is for reading only. To change anything, or if something looks wrong,
            {" "}please call {agency}.
          </p>
        </div>
      </header>

      <main className="family-sections">
        <section className="family-card" aria-labelledby="family-about">
          <h2 id="family-about">About {self ? "you" : name}</h2>
          <dl className="family-facts">
            <Fact label="Full name" value={profile.fullName} />
            <Fact label="Goes by" value={profile.preferredName} />
            <Fact label="Birthday" value={profile.dateOfBirth ? formatDateLong(profile.dateOfBirth) : ""} />
            <Fact label="Home" value={profile.home} />
            <Fact label="Language" value={profile.language} />
            <Fact label="Service coordinator" value={profile.serviceCoordinator} />
            <Fact
              label="Plan dates"
              value={profile.planStart && profile.planEnd
                ? `${formatDateLong(profile.planStart)} to ${formatDateLong(profile.planEnd)}`
                : ""}
            />
            <Fact label="Special diet" value={profile.specializedDiet} />
          </dl>
          <h3>Allergies</h3>
          {profile.allergies.length === 0 ? (
            <p className="family-empty">No allergies are on record.</p>
          ) : (
            <ul className="family-list">
              {profile.allergies.map((allergy) => (
                <li key={allergy.allergen}>
                  <strong>{allergy.allergen}</strong>
                  {allergy.reaction ? ` — ${allergy.reaction}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="family-card" aria-labelledby="family-goals">
          <h2 id="family-goals">Goals</h2>
          {programs.length === 0 ? (
            <p className="family-empty">There are no approved goals to show right now.</p>
          ) : (
            programs.map((program) => (
              <article key={`${program.name}-${program.effectiveOn}`} className="family-program">
                <h3>{program.name}</h3>
                <p className="family-quiet">
                  {formatDateLong(program.effectiveOn)} to {formatDateLong(program.expiresOn)}
                </p>
                {program.goals.length > 0 && (
                  <ul className="family-list">
                    {program.goals.map((goal, index) => <li key={`${goal}-${index}`}>{goal}</li>)}
                  </ul>
                )}
              </article>
            ))
          )}
        </section>

        <section className="family-card" aria-labelledby="family-appointments">
          <h2 id="family-appointments">Upcoming appointments</h2>
          {appointments.length === 0 ? (
            <p className="family-empty">No upcoming appointments are scheduled.</p>
          ) : (
            <ul className="family-appointments">
              {appointments.map((visit, index) => (
                <li key={`${visit.date}-${visit.startTime}-${index}`}>
                  <p className="family-when">
                    {dayLabel(visit.date)}, {clockLabel(visit.startTime)}
                  </p>
                  <p>
                    {visit.provider}
                    {visit.specialty ? ` (${visit.specialty})` : ""}
                  </p>
                  {visit.reason && <p className="family-quiet">For: {visit.reason}</p>}
                  {visit.place && <p className="family-quiet">Where: {visit.place}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="family-card" aria-labelledby="family-medicines">
          <h2 id="family-medicines">Medicines</h2>
          {medications.length === 0 ? (
            <p className="family-empty">No medicines are on record.</p>
          ) : (
            <ul className="family-medicines">
              {medications.map((med, index) => (
                <li key={`${med.name}-${index}`}>
                  <p className="family-med-name">
                    {med.name}
                    {med.strength ? ` ${med.strength}` : ""}
                  </p>
                  <p>
                    {[
                      med.dose,
                      med.asNeeded ? "Only when needed" : med.schedule,
                      med.asNeeded ? "" : medicineTimesLabel(med.times),
                    ].filter(Boolean).join(" · ")}
                  </p>
                  {med.purpose && <p className="family-quiet">For: {med.purpose}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="family-footnote">
          This view shows {self ? "your" : `${name}’s`} profile, goals, upcoming appointments and
          medicines only. {agency} decides who can see it and can end access at any time.
        </p>
      </main>
    </div>
  );
}
