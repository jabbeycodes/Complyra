/**
 * T803: what "View assignments" on a Staff row opens: the homes and people
 * this staff member works with. It used to open their New Hire Binder, or the
 * requirements register; both are still one step away from here (T571).
 */
import { FolderCheck, ListChecks } from "lucide-react";
import { Modal } from "../../components";
import StaffAssignmentsControl from "./StaffAssignmentsControl";

export default function StaffAssignmentsDialog({
  member,
  canManage,
  requirementCount,
  onOpenRequirements,
  onOpenBinder,
  onChanged,
  onClose,
}: {
  member: { id: string; name: string; site: string; siteId?: string | null; accountStatus?: string };
  /** members.manage_assignments: the only viewers the database lists extras for. */
  canManage: boolean;
  /** Requirements this person owns, among those the viewer can see. */
  requirementCount: number;
  onOpenRequirements?: () => void;
  onOpenBinder?: () => void;
  onChanged: (message: string) => void;
  onClose: () => void;
}) {
  const deactivated = member.accountStatus === "deactivated";
  return (
    <Modal title={`Assignments for ${member.name}`} onClose={onClose}>
      <div className="staff-access">
        <section>
          <h3>Houses and people</h3>
          {canManage && !deactivated ? (
            <StaffAssignmentsControl
              key={member.id}
              userId={member.id}
              name={member.name}
              homeSiteName={member.siteId ? member.site : ""}
              onChanged={onChanged}
            />
          ) : (
            <>
              <p>
                Home house: <strong>{(member.siteId && member.site) || "None set"}</strong>
              </p>
              <p className="cell-sub">
                {deactivated
                  ? "This account is deactivated. Sign-in is off and records are kept."
                  : "Any extra houses or people are shown to those who can manage assignments."}
              </p>
            </>
          )}
        </section>
        <section>
          <h3>Requirements and onboarding</h3>
          {requirementCount === 0 && <p className="cell-sub">No requirements you can see are assigned to {member.name}.</p>}
          <div className="staff-assignment-links">
            {requirementCount > 0 && onOpenRequirements && (
              <button type="button" className="button" onClick={onOpenRequirements}>
                <ListChecks size={16} aria-hidden="true" />
                Open {requirementCount === 1 ? "1 requirement" : `${requirementCount} requirements`}
              </button>
            )}
            {onOpenBinder && (
              <button type="button" className="button" onClick={onOpenBinder}>
                <FolderCheck size={16} aria-hidden="true" /> Open New Hire Binder
              </button>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
