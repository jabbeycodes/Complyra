/**
 * Saving and printing files inside the iOS/Android shell.
 *
 * The website saves a file by clicking a temporary <a download> link and
 * prints through a hidden iframe. Neither works inside the iOS WebView:
 * the click does nothing and the user is left with no file. In the store app
 * we write the file to the app's cache folder and open the system share sheet,
 * which offers Save to Files, Print, Mail, AirDrop and the rest.
 *
 * The Capacitor plugins are loaded on demand so the website bundle never
 * pulls them in on its main path.
 */

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the file."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      // result looks like "data:application/pdf;base64,AAAA…"
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

/** Keep the name readable but safe as a file path in the app's cache folder. */
export function safeShareName(name: string, fallback = "Complyrer file") {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

/** Default file name for a print request that did not come with one. */
export function printFileName(blob: Blob) {
  if (blob.type.includes("pdf")) return "Complyrer print.pdf";
  if (blob.type.includes("csv")) return "Complyrer export.csv";
  return "Complyrer file";
}

export async function shareFileNatively(name: string, blob: Blob) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  const path = safeShareName(name);
  const data = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path,
    data,
    directory: Directory.Cache,
    recursive: true,
  });
  try {
    await Share.share({ title: path, files: [written.uri] });
  } catch (err) {
    // Closing the share sheet without choosing anything is not an error.
    const message = err instanceof Error ? err.message : String(err);
    if (!/cancel/i.test(message)) throw err;
  }
}
