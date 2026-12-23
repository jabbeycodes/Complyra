import { useEffect, useState } from "react";
import { ArrowRight, Circle, CircleArrowRight, CircleCheck } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { createHrStore } from "../../data/hrStore";
import {
  firstStepStates,
  firstStepsComplete,
  firstStepsPutAway,
  firstStepsVisible,
  putFirstStepsAway,
  type FirstStepPage,
  type FirstStepState,
  type StepFact,
} from "./firstSteps";
import "./firstSteps.css";

const STATE_WORDS: Record<FirstStepState, string> = {
  done: "Done",
  next: "Do this next",
  todo: "To do",
  blocked: "Later",
  checking: "Checking…",
  unknown: "Could not check",
};

/** T645: a new agency administrator's first steps, each checked against real records. */
export default function FirstStepsCard({ onOpen }: { onOpen: (page: FirstStepPage) => void }) {
  const { api, session, workspace } = useData();
  const agencyId = session?.agencyId ?? "";
  const userId = session?.userId ?? "";
  const eligible = Boolean(
    session && workspace && session.roleKey === "administrator" && !session.platformAdmin,
  );
  const [hidden, setHidden] = useState(false);
  const away = hidden || !eligible || firstStepsPutAway(agencyId, userId);
  const [shift, setShift] = useState<StepFact>(null);
  const [medication, setMedication] = useState<StepFact>(null);

  useEffect(() => {
    if (away) return;
    let cancelled = false;
    const read = (check: Promise<boolean>, set: (fact: StepFact) => void) =>
      check.then(
        (fact) => !cancelled && set(fact),
        () => !cancelled && set("unknown"),
      );
    void read(createHrStore({ agencyId, userId, roleKey: "administrator" }).hasAnyShift(), setShift);
    void read(api.hasActiveMedicationOrder(), setMedication);
    return () => {
      cancelled = true;
    };
  }, [away, api, agencyId, userId]);

  const facts = {
    site: (workspace?.sites.length ?? 0) > 0,
    individual: (workspace?.individuals.length ?? 0) > 0,
    staff: Boolean(workspace?.staff.some((member) => member.id !== userId)),
    shift,
    medication,
  };
  const complete = firstStepsComplete(facts);
  useEffect(() => {
    if (!away && complete) putFirstStepsAway(agencyId, userId);
  }, [away, complete, agencyId, userId]);

  if (away || !firstStepsVisible(facts)) return null;
  const steps = firstStepStates(facts);
  const done = steps.filter((step) => step.state === "done").length;

  return (
    <section className="first-steps" aria-labelledby="first-steps-title">
      <h2 id="first-steps-title">Get your agency ready</h2>
      <p>{done} of {steps.length} done. Each step is ticked off when its record is saved.</p>
      <ol>
        {steps.map((step, index) => {
          const Icon = step.state === "done" ? CircleCheck : step.state === "next" ? CircleArrowRight : Circle;
          const open = step.state === "next" || step.state === "todo" || step.state === "unknown";
          return (
            <li key={step.key} className={`is-${step.state}`}>
              <Icon size={24} strokeWidth={2} aria-hidden="true" />
              <div className="first-steps-body">
                <h3>{index + 1}. {step.title}</h3>
                <span className="first-steps-state">{STATE_WORDS[step.state]}</span>
                {step.state !== "done" && <p>{step.waitingFor ?? step.detail}</p>}
              </div>
              {open && (
                <button
                  type="button"
                  className={`button${step.state === "next" ? " primary" : ""}`}
                  onClick={() => onOpen(step.page)}
                >
                  {step.action} <ArrowRight size={18} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div className="first-steps-foot">
        <button
          type="button"
          className="button"
          onClick={() => {
            putFirstStepsAway(agencyId, userId);
            setHidden(true);
          }}
        >
          Hide this list
        </button>
        <span>You can always read these steps in Help.</span>
      </div>
    </section>
  );
}
