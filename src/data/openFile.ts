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
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Save a text file (CSV, plain text) the same way on the website and in the app. */
export function downloadText(name: string, text: string, type = "text/csv;charset=utf-8") {
  downloadBlob(name, new Blob([text], { type }));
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
