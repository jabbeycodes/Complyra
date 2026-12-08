import { publicAppOrigin } from "../mobile/native";

export function canResetStaffPassword(roleKey: string, targetRoleKey?: string) {
  return roleKey === "administrator" || (roleKey === "hr" && targetRoleKey !== "administrator");
}

export function passwordResetLink(token: string) {
  const origin = typeof window === "undefined" ? "https://secure.complyrer.com" : publicAppOrigin();
  return new URL(`/#/set-password/${token}`, origin).href;
}

export function validRecoveryPassword(password: string) {
  return [...password].length >= 8 && new TextEncoder().encode(password).length <= 72;
}
