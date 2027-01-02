import { CircleAlert, ClipboardCheck, Clock } from "lucide-react";
import type { PersonalWorkItem } from "../../data/dashboard";
import { taskGroups } from "../../data/taskQueue";
import { taskDueText, taskHouseSuffix } from "./taskText";
import "./tasksPhone.css";

const TONES = {
  overdue: { label: "Overdue", Icon: CircleAlert },
  due: { label: "Due", Icon: Clock },
  review: { label: "Needs review", Icon: ClipboardCheck },
} as const;

/** My Tasks: the whole personal queue under its due headings (T837). */
export default function MobileTasks({
  items,
  agencyName,
  today,
  onOpen,
}: {
  items: readonly PersonalWorkItem[];
  agencyName: string;
  /** The agency's Central day. */
  today: string;
  onOpen: (item: PersonalWorkItem) => void;
}) {
  return (
    <div>
      <p className="msh-section-note">Your due and priority work across {agencyName}.</p>
      {items.length === 0 && <p className="msh-empty">Nothing due for you right now.</p>}
      {taskGroups(items, today).map((group) => (
        <section key={group.id} className="msh-task-group" aria-labelledby={`msh-tasks-${group.id}`}>
          <h2 id={`msh-tasks-${group.id}`}>{`${group.label} (${group.items.length})`}</h2>
          <div className="msh-list">
            {group.items.map((item) => {
              const { label, Icon } = TONES[item.tone];
              const due = taskDueText(item, today);
              return (
                <button key={item.id} type="button" className="msh-row" onClick={() => onOpen(item)}>
                  <span className="msh-row-main">
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                    <small className={`msh-status-text msh-task-status ${item.tone}`}>
                      <Icon size={15} aria-hidden="true" />
                      <span>
                        {label}
                        {due && ` · ${due}`}
                        {taskHouseSuffix(item)}
                      </span>
                    </small>
                  </span>
                  <span className="msh-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
