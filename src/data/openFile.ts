import { isNativeApp } from "../mobile/native";

/** Phone app: hand the file to the system share sheet (save, print, send). */
async function shareNative(name: string, blob: Blob) {
  try {
    const { shareFile } = await import("../mobile/nativeFiles");
    await shareFile(name, blob);
  } catch {
    const { showToast } = await import("../components/AppToast");
    showToast("Could not open that file.", { variant: "error" });
  }
}

/** View a file: a new tab on the website, the share sheet in the phone app. */
export function openBlob(name: string, blob: Blob) {
  if (isNativeApp()) return void shareNative(name, blob);
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadBlob(name: string, blob: Blob) {
  if (isNativeApp()) return void shareNative(name, blob);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // Attach before clicking: some browsers ignore a click on a detached
  // link, and the download silently never starts (X10).
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function printBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement("iframe");
  frame.style.position = "fixed";
  frame.style.right = "0";
  frame.style.bottom = "0";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  frame.src = url;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 2000);
  };
  document.body.appendChild(frame);
}

export async function openPrintable(name: string, blob: Blob, mode: "download" | "print") {
  if (mode === "print" && !isNativeApp()) printBlob(blob);
  else downloadBlob(name, blob);
}
