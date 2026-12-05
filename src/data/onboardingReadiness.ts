import type { IndividualProfile } from "./planStack";

export function onboardingReadiness(
  pcspFiled: boolean,
  ispGoalRecorded: boolean,
  profile: Pick<IndividualProfile, "allergies" | "allergiesStamp"> | null,
) {
  const allergiesReviewed = Boolean(profile?.allergies.length || profile?.allergiesStamp);
  const completed = Number(pcspFiled) + Number(ispGoalRecorded) + Number(allergiesReviewed);
  return Math.round(completed / 3 * 100);
}
