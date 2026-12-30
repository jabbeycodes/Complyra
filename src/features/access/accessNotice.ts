/**
 * Admission upgrade (2026-12-19): plain words instead of a silent redirect.
 *
 * A chart or site address this seat cannot open used to land on the list
 * page with no explanation, so a nurse or DSP sent a link to a newly
 * admitted person just saw "Individuals" and assumed the person was
 * missing. The router still never opens what the seat cannot see (the
 * data layer decides that); it now says why, and who can change it.
 */

export interface AccessNotice {
  /** The page the notice belongs to (it shows only there). */
  page: string;
  title: string;
  message: string;
}

const SITE_ROLES = new Set(["dsp", "nurse", "house_manager"]);

/** Why a chart address did not open, for this seat. */
export function chartAccessNotice(roleKey: string, page: string, canOpenCharts: boolean): AccessNotice {
  if (!canOpenCharts) {
    return {
      page,
      title: "You cannot open Individual charts",
      message: "Your role does not include Individual charts. If you need one for your work, ask an administrator to change your access.",
    };
  }
  if (SITE_ROLES.has(roleKey)) {
    return {
      page,
      title: "That person is not in your access",
      message:
        roleKey === "house_manager"
          ? "You see the people who live at your home and anyone assigned to you. Ask a program manager or administrator to add you to this person or to their home."
          : "You see the people who live at your home and anyone a manager has assigned to you. Ask your house manager or program manager to add you to this person or to their home.",
    };
  }
  return {
    page,
    title: "That person is not in your access",
    message: "The chart was not found in the homes you can see. It may have been moved or removed. Ask an administrator if you think you should see it.",
  };
}

/** Why a signature sheet's address did not open. */
export function sheetAccessNotice(): AccessNotice {
  return {
    page: "Acknowledgments",
    title: "That signature sheet did not open",
    message: "It is not in the sheets you can see. It may be for a person outside your access. The sheets you can open are listed here.",
  };
}

/** Why a staff member's assignments did not open. */
export function staffAccessNotice(): AccessNotice {
  return {
    page: "Staff",
    title: "That staff member is not in your access",
    message: "They are not in the staff you can see. The staff you can open are listed here.",
  };
}

/** Why a site address did not open, for this seat. */
export function siteAccessNotice(roleKey: string, page: string): AccessNotice {
  return {
    page,
    title: "That home is not in your access",
    message: SITE_ROLES.has(roleKey)
      ? "You see your own home and any home a manager has assigned to you. Ask a program manager or administrator to add you to this home."
      : "The home was not found in the sites you can see. It may have been removed. Ask an administrator if you think you should see it.",
  };
}
