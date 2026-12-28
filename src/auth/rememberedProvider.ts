/**
 * T661: the provider code this device last signed in with. After sign-out
 * the form came back empty with a sample agency's code as its hint, which
 * read as "it switched me to another agency". Only the code is kept: never
 * a username or anything about the person.
 */
const KEY = "complyrer.lastProviderCode";

export function rememberedProviderCode(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberProviderCode(code: string): void {
  const clean = code.trim();
  if (!clean) return;
  try {
    window.localStorage.setItem(KEY, clean);
  } catch {
    // Storage unavailable: the field simply starts empty, as before.
  }
}
