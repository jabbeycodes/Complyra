/**
 * T645: what a newly approved agency does first, in order. Pure rules; the
 * card reads the facts and the Help page prints the same words.
 */
export type FirstStepKey = "site" | "individual" | "staff" | "shift" | "medication";
/** Where a step's button goes. "Team schedule" is a tab of the Employee Hub. */
export type FirstStepPage = "Sites & programs" | "Individuals" | "Staff" | "Team schedule" | "Medication orders";

export const FIRST_STEPS: readonly {
  key: FirstStepKey;
  title: string;
  detail: string;
  action: string;
  page: FirstStepPage;
}[] = [
  {
    key: "site",
    title: "Add your first home",
    detail: "Everything else belongs to a home, so start here. You need its name and address.",
    action: "Add a home",
    page: "Sites & programs",
  },
  {
    key: "individual",
    title: "Add your first Individual",
    detail: "Add each person you support and choose the home they live in.",
    action: "Add an Individual",
    page: "Individuals",
  },
  {
    key: "staff",
    title: "Invite your staff",
    detail: "Each person gets a link to set up their own sign-in. Include your registered nurse: only a nurse can add medication orders. This is done once the first person has signed up.",
    action: "Invite staff",
    page: "Staff",
  },
  {
    key: "shift",
    title: "Schedule the first shift",
    detail: "Choose the home, the staff member and the exact time, then publish it so they are told.",
    action: "Open the schedule",
    page: "Team schedule",
  },
  {
    key: "medication",
    title: "Start the first medication record",
    detail: "Your nurse adds the medication order with its prescription and activates it. It then shows on the medication record (MAR).",
    action: "Open medication orders",
    page: "Medication orders",
  },
];

/** true / false once known; null while loading; "unknown" when it could not be read. */
export type StepFact = boolean | null | "unknown";
export type FirstStepFacts = Record<FirstStepKey, StepFact>;
export type FirstStepState = "done" | "next" | "todo" | "blocked" | "checking" | "unknown";

const NEEDS: Partial<Record<FirstStepKey, { key: FirstStepKey; text: string }[]>> = {
  individual: [{ key: "site", text: "Add a home first." }],
  shift: [
    { key: "site", text: "Add a home first." },
    { key: "staff", text: "Your first staff member needs to sign up first." },
  ],
  medication: [{ key: "individual", text: "Add an Individual first." }],
};

export function firstStepStates(facts: FirstStepFacts) {
  let nextGiven = false;
  return FIRST_STEPS.map((step) => {
    const fact = facts[step.key];
    const missing = NEEDS[step.key]?.find((need) => facts[need.key] === false);
    let state: FirstStepState;
    if (fact === true) state = "done";
    else if (fact === null) state = "checking";
    else if (fact === "unknown") state = "unknown";
    else if (missing) state = "blocked";
    else if (nextGiven) state = "todo";
    else {
      state = "next";
      nextGiven = true;
    }
    return { ...step, state, waitingFor: state === "blocked" ? missing!.text : null };
  });
}

export function firstStepsComplete(facts: FirstStepFacts) {
  return FIRST_STEPS.every((step) => facts[step.key] === true);
}

/**
 * The card shows only when a step is known to be open. An agency that is
 * already running never sees it flash up while the last checks load, or
 * because one of them failed.
 */
export function firstStepsVisible(facts: FirstStepFacts) {
  return FIRST_STEPS.some((step) => facts[step.key] === false);
}

const key = (agencyId: string, userId: string) => `complyrer.firstSteps.${agencyId}.${userId}`;

/** Finished or hidden: remembered on this device, so the checks run no more. */
export function firstStepsPutAway(agencyId: string, userId: string) {
  try {
    return window.localStorage.getItem(key(agencyId, userId)) === "1";
  } catch {
    return false;
  }
}

export function putFirstStepsAway(agencyId: string, userId: string) {
  try {
    window.localStorage.setItem(key(agencyId, userId), "1");
  } catch {
    // Shown again next time.
  }
}
