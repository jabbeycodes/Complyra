import { nativePlatform } from "./native";

/**
 * Files in the phone app. A web view cannot download or print a blob, so the
 * file goes to the app private cache and the system share sheet opens
 * (save, print, send). Exports can hold PHI: each one replaces the last, and
 * the folder is emptied when the app starts. On iOS the copy is also removed
 * as soon as the sheet or print dialog is done with it.
 */
export interface FileBridge {
  /**
   * True when share() and print() settle only after the other app has the file
   * (iOS: both report from their completion handlers), so it can go then. On
   * Android the chooser can answer while the other app is still reading.
   */
  doneWhenSettled: boolean;
  clear(): Promise<void>;
  /** Writes base64 content and returns a shareable uri. */
  write(name: string, base64: string): Promise<string>;
  share(title: string, uri: string): Promise<void>;
  /** T546: the system print dialog for a written file (PagePrinter.printFile). */
  print(title: string, uri: string): Promise<void>;
}

const FOLDER = "exports";

export function safeFileName(name: string): string {
  const cleaned = name
    .split(/[\\/:*?"<>|\u0000-\u001f]/)
    .map((part) => part.replace(/^[.\s]+$/, ""))
    .reduce((out, part, i, all) => out + part + (i < all.length - 1 && out + part ? "-" : ""), "")
    .trim();
  return cleaned || "document";
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** Runs `use` on the written file, then removes the file where that is safe. */
async function withFile<T>(name: string, blob: Blob, files: FileBridge, use: (safe: string, uri: string) => Promise<T>): Promise<T> {
  const safe = safeFileName(name);
  await files.clear();
  try {
    return await use(safe, await files.write(safe, await toBase64(blob)));
  } finally {
    if (files.doneWhenSettled) {
      // A cleanup that fails must not hide what happened to the share; the next export or start clears it.
      await files.clear().catch((err) => console.warn("Could not remove the exported copy", err));
    }
  }
}

async function shareWritten(files: FileBridge, safe: string, uri: string): Promise<void> {
  try {
    await files.share(safe, uri);
  } catch (err) {
    if (!/cancel/i.test(err instanceof Error ? err.message : "")) throw err;
  }
}

export async function shareFile(name: string, blob: Blob, bridge?: FileBridge): Promise<void> {
  const files = bridge ?? (await capacitorFiles());
  await withFile(name, blob, files, (safe, uri) => shareWritten(files, safe, uri));
}

/**
 * T546: "Print" in the phone app opens the system print dialog on the file.
 * When that cannot open (an older app binary without PagePrinter.printFile,
 * or no printing on the device) the share sheet opens instead, which has
 * Print among its actions. Throws only when neither could open.
 */
export async function printFile(name: string, blob: Blob, bridge?: FileBridge): Promise<"print" | "share"> {
  const files = bridge ?? (await capacitorFiles());
  return withFile(name, blob, files, async (safe, uri) => {
    try {
      await files.print(safe, uri);
      return "print";
    } catch {
      await shareWritten(files, safe, uri);
      return "share";
    }
  });
}

export async function capacitorFiles(): Promise<FileBridge> {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const { registerPlugin } = await import("@capacitor/core");
  const printer = registerPlugin<{ printFile(options: { url: string; title: string }): Promise<unknown> }>(
    "PagePrinter",
  );
  return {
    doneWhenSettled: nativePlatform() === "ios",
    async clear() {
      await Filesystem.rmdir({ path: FOLDER, directory: Directory.Cache, recursive: true }).catch(() => undefined);
    },
    async write(name, data) {
      const { uri } = await Filesystem.writeFile({
        path: `${FOLDER}/${name}`, data, directory: Directory.Cache, recursive: true,
      });
      return uri;
    },
    async share(title, uri) {
      await Share.share({ title, files: [uri] });
    },
    async print(title, uri) {
      await printer.printFile({ url: uri, title });
    },
  };
}
