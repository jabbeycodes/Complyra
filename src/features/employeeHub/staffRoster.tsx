/**
 * The Employee Hub's payroll roster. It keeps deactivated people (T664: their
 * last timecard still has to be paid), so it is longer than every other staff
 * count. The rows and the count say so in one set of words.
 */
import { personLabel } from "../../components/personLabel";
import { roleLabel } from "../../data/status";
import type { HubStaffEntry } from "./EmployeeHubPage";

type RosterPerson = Pick<HubStaffEntry, "userId" | "fullName" | "deactivated">;

type LabelRow = Pick<RosterPerson, "userId" | "fullName" | "deactivated"> &
  Partial<Pick<HubStaffEntry, "roleKey" | "siteName" | "email">>;

const forLabel = (row: LabelRow) => ({
  id: row.userId,
  name: row.fullName,
  role: row.roleKey ? roleLabel(row.roleKey) : undefined,
  site: row.siteName,
  email: row.email,
});

/**
 * How a staff member reads in the Employee Hub. In a list they are picked
 * from, pass that list: two who share a name then also show what differs.
 */
export function hubStaffLabel(person: LabelRow, pickedFrom: readonly LabelRow[] = []): string {
  const name = personLabel(forLabel(person), pickedFrom.map(forLabel));
  return person.deactivated ? `${name} (deactivated)` : name;
}

/** "13 current staff · 4 deactivated, kept for final pay" */
export function rosterCountText(staff: readonly Pick<RosterPerson, "deactivated">[]): string {
  const left = staff.filter((person) => person.deactivated).length;
  const current = `${staff.length - left} current staff`;
  return left ? `${current} · ${left} deactivated, kept for final pay` : current;
}

export function EmployeeNumberRoster({
  staff,
  numberOf,
  busy,
  onChange,
}: {
  staff: readonly RosterPerson[];
  numberOf: (staffId: string) => number | null;
  busy: boolean;
  onChange: (staffId: string, current: number | null) => void;
}) {
  return (
    <>
      <p className="hub-sub">{rosterCountText(staff)}</p>
      <ul className="hub-list" aria-label="Employee numbers">
        {staff.map((person) => {
          const n = numberOf(person.userId);
          return (
            <li className="hub-list-item" key={person.userId} data-testid="employee-number-row">
              <div className="hub-item-main">
                <span className="hub-item-title">{hubStaffLabel(person)}</span>
                <span className="hub-item-sub">
                  {n === null ? "No number yet — one is assigned at the next payroll export" : `Employee #${n}`}
                </span>
              </div>
              <div className="hub-row">
                <button className="hub-btn" disabled={busy} onClick={() => onChange(person.userId, n)}>
                  Change
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
