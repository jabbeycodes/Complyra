import type { Appointment } from "../../data/appointments";
import type { Medication } from "../../data/chart";
import type { WorkspaceView } from "../../data/localApi";
import { runPrintable } from "../../data/openFile";
import type { IndividualProfile } from "../../data/planStack";
import type { ConsultationForm } from "../../data/consultationForms";
import type { SessionUser } from "../../data/types";
import {
  buildConsultationPacketPdf,
  consultationPacketFileName,
  filledConsultationFileName,
} from "../../pdf/consultationPacketPdf";

export async function generateConsultationPacket(input: {
  recordGenerated: (appointmentId: string) => Promise<void>;
  session: SessionUser;
  workspace: WorkspaceView;
  person: { name: string; dateOfBirth: string; site: string; siteId: string };
  profile: IndividualProfile;
  appointment: Appointment;
  medications: Medication[];
  /** "file" builds the PDF and returns it without opening it. */
  mode: "download" | "print" | "file";
  /** A form filled in the app: the packet prints its answers. */
  visit?: ConsultationForm | null;
}): Promise<File | void> {
  if (input.mode === "file") {
    const { name, blob } = await makePacket(input);
    return new File([blob], name, { type: "application/pdf" });
  }
  await runPrintable(input.mode, () => makePacket(input), { toast: true });
}

async function makePacket(input: Parameters<typeof generateConsultationPacket>[0]) {
  const generatedAt = new Date().toISOString();
  await input.recordGenerated(input.appointment.id);
  const site = input.workspace.sites.find((row) => row.id === input.person.siteId);
  const doc = buildConsultationPacketPdf({
    agencyName: input.session.agencyName,
    individualName: input.person.name,
    dateOfBirth: input.person.dateOfBirth,
    siteName: input.person.site,
    programName: site?.program ?? "",
    profile: input.profile,
    appointment: input.appointment,
    medications: input.medications,
    generatedByName: input.session.fullName,
    generatedAt,
    logoDataUrl: input.workspace.branding.logoUrl ?? null,
    visit: input.visit ?? null,
  });
  const name = input.visit
    ? filledConsultationFileName(input.person.name, input.appointment.startsOn)
    : consultationPacketFileName(input.person.name, input.appointment.startsOn);
  return { name, blob: doc.output("blob") as Blob };
}
