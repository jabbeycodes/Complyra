import type { GerTypeDetails } from "../data/gerTypeQuestions";

/** T836: reports with every question answered, for tests about something else. */
export const ANSWERED_FALL: GerTypeDetails = {
  seen: "Yes, it was witnessed", hurt: "No", head: "No", vitals: "No", vitalsWhy: "Refused", nurse: "No", guardian: "No guardian or family",
};
export const ANSWERED_MED: GerTypeDetails = {
  medError: "Wrong dose", medicine: "Evening tablet", reaction: "No", nurse: "No", guardian: "No guardian or family",
};
