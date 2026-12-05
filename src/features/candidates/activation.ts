import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyReadinessChanged } from "../../data/readinessSignal";

export interface ActivationInvitation {
  employeeId: string;
  token: string;
  emailSent: boolean;
}

export function employeeActivationToken(hash: string) {
  return /^#\/employee-activate\/([0-9a-f]{64})$/.exec(hash)?.[1];
}

export function activationUrl(token: string) {
  return `${window.location.origin}${window.location.pathname}#/employee-activate/${token}`;
}

export async function provisionEmployee(client: SupabaseClient, body: Record<string, unknown>): Promise<ActivationInvitation> {
  const { data, error } = await client.functions.invoke("invite-member", { body });
  if (error) {
    const response = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
    throw new Error(response?.error ?? "Could not create the employee invitation.");
  }
  if (!data?.token) throw new Error("Could not confirm the employee invitation.");
  if (body.candidateId) notifyReadinessChanged();
  return data;
}
