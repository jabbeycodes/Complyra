/**
 * Saving and printing files inside the iOS/Android shell.
 *
 * The website saves a file by clicking a temporary <a download> link and
 * prints through a hidden iframe. Neither works inside the iOS WebView:
 * the click does nothing and the user is left with no file. In the store app
 * we write the file to the app's cache folder and open the system share sheet,
 * which offers Save to Files, Print, Mail, AirDrop and the rest.
 *
 * Exports can hold signed acknowledgments, audit reports and HR records, so
 * the cached copy is deleted as soon as the share sheet settles, whether the
 * user shared, cancelled or the share failed. The share call only settles
 * once the chosen target has finished receiving the file, so deleting after
 * it is safe.
 *
 * The Capacitor plugins are loaded on demand so the website bundle never
 * pulls them in on its main path.
 */

/** The three device operations the share flow needs. Injected in tests. */
export type NativeFileApi = {
  /** Write base64 data to the app cache and return a file URI the share sheet can read. */
  write(path: string, base64: string): Promise<string>;
  /** Remove the cached file. */
  remove(path: string): Promise<void>;
  /** Open the system share sheet; settles once the user is done with it. */
  share(title: string, uri: string): Promise<void>;
};

async function capacitorFileApi(): Promise<NativeFileApi> {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  return {
    async write(path, data) {
      const written = await Filesystem.writeFile({
        path,
        data,
        directory: Directory.Cache,
        recursive: true,
      });
      return written.uri;
    },
    async remove(path) {
      await Filesystem.deleteFile({ path, directory: Directory.Cache });
    },
    async share(title, uri) {
      await Share.share({ title, files: [uri] });
    },
  };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Build the binary string in slices so large PDFs don't overflow the call stack.
  let binary = "";
  const slice = 0x8000;
  for (let i = 0; i < bytes.length; i += slice) {
    binary += String.fromCharCode(...bytes.subarray(i, i + slice));
  }
  return btoa(binary);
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

/** Closing the share sheet without choosing anything is not an error. */
export function isShareCancel(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return /cancel/i.test(message);
}

export async function shareFileNatively(name: string, blob: Blob, api?: NativeFileApi) {
  const files = api ?? (await capacitorFileApi());
  const path = safeShareName(name);
  const data = await blobToBase64(blob);
  const uri = await files.write(path, data);
  try {
    await files.share(path, uri);
  } catch (err) {
    if (!isShareCancel(err)) throw err;
  } finally {
    try {
      await files.remove(path);
    } catch (cleanupErr) {
      // Never mask the share result. The OS may also clear the cache later.
      console.warn("Could not remove the temporary export file", cleanupErr);
    }
  }
}
