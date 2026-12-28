/**
 * UI half of the medication-administration clearance gate
 * (see ../data/medClearance). Returns true only when the signed-in user
 * is a DSP whose own training profile has loaded and is NOT cleared —
 * the exact state the Training page renders as NOT CLEARED. While the
 * profile is loading (or if it fails to load) the controls stay as they
 * were: the API gate is the enforcement of record, so an uncleared write
 * still cannot land, and a cleared DSP never sees a false lock flash.
 *
 * T269: useMedAdminLockState also returns the lock reason WITH the path
 * to clearance (the gate's remaining reasons; D55: never hours) from the same
 * profile, so surfaces never show a bare "unlocks when cleared".
 */
import { useEffect, useState } from "react";
import type { ComplyraApi } from "../data/localApi";
import type { SessionUser, StaffTrainingProfile } from "../data/types";
import {
  medAdminClearanceMessage,
  medAdminLocked,
  roleRequiresMedClearance,
} from "../data/medClearance";

export interface MedAdminLockState {
  locked: boolean;
  /** The reason with the path to clearance; null while not locked. */
  message: string | null;
}

export function useMedAdminLockState(
  api: ComplyraApi,
  session: SessionUser | null,
): MedAdminLockState {
  const userId = session?.userId ?? null;
  const roleKey = session?.roleKey ?? null;
  const [profile, setProfile] = useState<StaffTrainingProfile | null>(null);

  useEffect(() => {
    if (!userId || !roleKey || !roleRequiresMedClearance(roleKey)) {
      setProfile(null);
      return;
    }
    let live = true;
    setProfile(null);
    api
      .getStaffTrainingProfile(userId)
      .then((loaded) => {
        if (live) setProfile(loaded);
      })
      .catch(() => {
        // Leave clearance unknown: controls render as before and the API
        // refuses an uncleared write with the plain reason.
        if (live) setProfile(null);
      });
    return () => {
      live = false;
    };
  }, [api, userId, roleKey]);

  const locked = medAdminLocked(roleKey ?? "", profile ? profile.clearedForInRatio : null);
  return { locked, message: locked ? medAdminClearanceMessage(profile) : null };
}

export function useMedAdminLock(
  api: ComplyraApi,
  session: SessionUser | null,
): boolean {
  return useMedAdminLockState(api, session).locked;
}
