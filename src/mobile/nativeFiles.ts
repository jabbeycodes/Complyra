/**
 * Files in the phone app. A web view cannot download or print a blob, so the
 * file goes to the app private cache and the system share sheet opens
 * (save, print, send). Exports can hold PHI: each one replaces the last, and
 * the folder is emptied when the app starts.
 */
export interface FileBridge {
  clear(): Promise<void>;
  /** Writes base64 content and returns a shareable uri. */
  write(name: string, base64: string): Promise<string>;
  share(title: string, uri: string): Promise<void>;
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

export async function shareFile(name: string, blob: Blob, bridge?: FileBridge): Promise<void> {
  const files = bridge ?? (await capacitorFiles());
  const safe = safeFileName(name);
  await files.clear();
  const uri = await files.write(safe, await toBase64(blob));
  try {
    await files.share(safe, uri);
  } catch (err) {
    if (!/cancel/i.test(err instanceof Error ? err.message : "")) throw err;
  }
}

export async function capacitorFiles(): Promise<FileBridge> {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  return {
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
  };
}
