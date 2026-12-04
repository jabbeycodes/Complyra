import { isNativeApp } from "../mobile/native";
import { printFileName, shareFileNatively } from "../mobile/nativeFiles";

function shareInApp(name: string, blob: Blob) {
  void shareFileNatively(name, blob).catch((err) => {
    // Surface the failure instead of leaving the user wondering where the file went.
    console.error("Could not open the share sheet", err);
    window.alert("Complyrer couldn't open this file on your device. Please try again.");
  });
}

export function downloadBlob(name: string, blob: Blob) {
  if (isNativeApp()) {
    shareInApp(name, blob);
    return;
  }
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

export function printBlob(blob: Blob, name?: string) {
  if (isNativeApp()) {
    // The share sheet includes Print, plus Save to Files for later.
    shareInApp(name ?? printFileName(blob), blob);
    return;
  }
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
  if (mode === "print") printBlob(blob, name);
  else downloadBlob(name, blob);
}
