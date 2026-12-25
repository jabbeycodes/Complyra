import { readCertificateText, type CertificateReading } from "../../data/certificateSubmissions";
import { defaultLoaders, extractTextFromBytes } from "../documents/extractText";

/**
 * Reads a certificate PDF's own text, in this browser. Photos and scans have
 * no text to read, so they return null and the details are typed in.
 */
export async function readCertificateFile(bytes: Uint8Array, contentType: string): Promise<CertificateReading | null> {
  if (contentType !== "application/pdf") return null;
  try {
    // pdf.js takes ownership of the buffer it is given, so it gets a copy.
    // No page is drawn: only typed text is used.
    const { text } = await extractTextFromBytes(bytes.slice(), "pdf", { ...defaultLoaders, rasterizer: undefined });
    const reading = readCertificateText(text);
    return Object.values(reading).some(Boolean) ? reading : null;
  } catch {
    return null;
  }
}

export function fileContentType(file: File): string {
  return file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
}
