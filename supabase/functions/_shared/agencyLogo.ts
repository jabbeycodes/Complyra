/**
 * The agency logo for a PDF drawn inside an edge function, as a data URL, or
 * null when it is not an image the function can safely embed. A PNG is
 * decoded to raw pixels while drawing, so its pixel count is capped as well
 * as its size: a signature must never fail over branding.
 */
export const EDGE_LOGO_MAX_BYTES = 1_500_000;
export const EDGE_LOGO_MAX_PIXELS = 2_000_000;

export function agencyLogoDataUrl(bytes: Uint8Array): string | null {
  if (bytes.length < 24 || bytes.length > EDGE_LOGO_MAX_BYTES) return null;
  const png = [0x89, 0x50, 0x4e, 0x47].every((value, i) => bytes[i] === value);
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!png && !jpeg) return null;
  if (png) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getUint32(16) * view.getUint32(20) > EDGE_LOGO_MAX_PIXELS) return null;
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/${png ? 'png' : 'jpeg'};base64,${btoa(binary)}`;
}
