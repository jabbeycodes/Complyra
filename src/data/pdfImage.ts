/**
 * T546: an image (a person's photo, the agency logo) for a printed PDF, as a
 * PNG/JPEG data URL — the two formats jsPDF embeds. Images arrive as a data
 * URL or a signed storage URL and may be WebP or another format the web view
 * decodes; those are redrawn to JPEG on a canvas, in full color. An image
 * is a nicety on a printout: any failure returns null and the document
 * prints without it, never blocks.
 */
import { blobToDataUrl } from "./branding";
import { settleWithin } from "./settleWithin";

/** T701: how long a picture may hold up a printout before the page prints without it. */
export const IMAGE_LIMIT_MS = 8_000;

const EMBEDDABLE = /^data:image\/(png|jpe?g);base64,/i;

export async function imageDataUrlForPdf(
  url: string | null | undefined,
  deps: {
    fetchImpl?: typeof fetch;
    toJpeg?: (blob: Blob) => Promise<string | null>;
  } = {},
): Promise<string | null> {
  const source = (url ?? "").trim();
  if (!source) return null;
  if (EMBEDDABLE.test(source)) return source;
  try {
    return await settleWithin(readImage(source, deps), IMAGE_LIMIT_MS);
  } catch {
    return null;
  }
}

async function readImage(
  source: string,
  deps: { fetchImpl?: typeof fetch; toJpeg?: (blob: Blob) => Promise<string | null> },
): Promise<string | null> {
  const response = await (deps.fetchImpl ?? fetch)(source);
  if (!response.ok) return null;
  const blob = await response.blob();
  if (/^image\/(png|jpe?g)$/i.test(blob.type)) return blobToDataUrl(blob);
  return (deps.toJpeg ?? redrawAsJpeg)(blob);
}

/** Redraw any image the web view can decode as a color JPEG (white behind transparency). */
async function redrawAsJpeg(blob: Blob): Promise<string | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    const out = canvas.toDataURL("image/jpeg", 0.9);
    return EMBEDDABLE.test(out) ? out : null;
  } finally {
    bitmap.close?.();
  }
}
