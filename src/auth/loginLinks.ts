import { publicAppOrigin } from "../mobile/native";

/** The marketing site's contact form (also the App Store Support URL). */
export const BOOK_A_DEMO_URL = "https://complyrer.com/#contact";

export type LoginFooterLink = { label: string; href: string };

/**
 * The sign-in footer. Every address is absolute: inside the phone app a
 * relative "/privacy" would point at the app's own local bundle, not the
 * website. The legal pages come from the app's public address — the same
 * pages the website's sign-in has always opened.
 */
export function loginFooterLinks(): LoginFooterLink[] {
  const origin = publicAppOrigin();
  return [
    { label: "Privacy", href: `${origin}/privacy` },
    { label: "Terms", href: `${origin}/terms` },
    { label: "Security", href: `${origin}/security` },
    { label: "Book a demo", href: BOOK_A_DEMO_URL },
  ];
}
