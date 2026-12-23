import { Circle, CircleCheck, Clock3, Mail } from "lucide-react";
import { REVIEW_CONTACT_EMAIL, reviewContactHref } from "./agencySetupForm";
import "./setupAgency.css";

/**
 * T645: the whole path from the setup form to a working agency, shown on the
 * form, on the confirmation and while waiting. `current` is the step the
 * person is on now; steps before it are done.
 */
const STEPS = [
  { title: "Send the setup form", detail: "You choose a provider code and the first administrator." },
  { title: "Sign in and choose a new password", detail: "Use the provider code, username and password from the form." },
  { title: "ComplyRer reviews your agency", detail: "Your workspace stays closed until the review is done." },
  {
    title: "Your workspace opens",
    detail: "A short list walks you through your first home, Individual, staff member, shift and medication.",
  },
] as const;

export type SetupStage = 1 | 2 | 3;

export function SetupRoadmap({ current, brief = false }: { current: SetupStage; brief?: boolean }) {
  return (
    <section className="setup-roadmap" aria-labelledby="setup-roadmap-title">
      <h2 id="setup-roadmap-title">What happens next</h2>
      <ol>
        {STEPS.map((step, index) => {
          const number = index + 1;
          const state = number < current ? "done" : number === current ? "now" : "later";
          const Icon = state === "done" ? CircleCheck : state === "now" ? Clock3 : Circle;
          return (
            <li key={step.title} className={`is-${state}`} aria-current={state === "now" ? "step" : undefined}>
              <Icon size={22} strokeWidth={2} aria-hidden="true" />
              <div>
                <strong>{number}. {step.title}</strong>{" "}
                <span className="setup-roadmap-state">
                  {state === "done" ? "Done" : state === "now" ? "You are here" : "Later"}
                </span>
                {!brief && <p>{step.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** T646: what the review looks at, how long it takes, and who to ask. */
export function ReviewFacts({ agencyCode }: { agencyCode?: string }) {
  return (
    <section className="setup-review" aria-labelledby="setup-review-title">
      <h2 id="setup-review-title">About the review</h2>
      <ul>
        <li>The reviewer sees your agency name, home state, provider code, and any email or phone you gave.</li>
        <li>There is no set review time. We do not send an email when it is done, so sign in to check.</li>
        <li>Questions, or need to fix a mistake? Email us and include your provider code.</li>
      </ul>
      <a className="button full setup-contact" href={reviewContactHref(agencyCode)}>
        <Mail size={20} strokeWidth={2} aria-hidden="true" /> Email {REVIEW_CONTACT_EMAIL}
      </a>
    </section>
  );
}
