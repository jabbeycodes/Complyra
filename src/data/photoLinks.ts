/**
 * Keeps the signed links to Individuals' photos in this tab's memory. A new
 * link is a new address, so signing one on every workspace load made the
 * browser download pictures it was already showing.
 *
 * Only the link is kept. Which photos this person may see is read from the
 * database on every load, and a photo missing from that answer loses its link.
 * A file never changes under its path: a new photo is a new path.
 *
 * Nothing is written to the device. ReferenceCache drops the links with
 * everything else when the signed-in person, their role or their home changes.
 */
const REUSE_MS = 60 * 60_000;

/** Links the browser could not load. */
const failed = new Set<string>();

/** A picture did not load: the next workspace load signs a new link for it. */
export function reportFailedPhoto(url: string) {
  // The demo's photos are data: addresses, which are never signed.
  if (url.startsWith("http")) failed.add(url);
}

export class PhotoLinks {
  private kept = new Map<string, { at: number; url: string }>();

  /** A signing request already on its way fills the old map, which nobody reads. */
  clear() {
    this.kept = new Map();
    failed.clear();
  }

  /** A link for each path, signing only those without one to reuse. */
  async read(paths: string[], sign: (paths: string[]) => Promise<Map<string, string>>): Promise<Map<string, string>> {
    const kept = this.kept;
    const at = Date.now();
    for (const [path, link] of kept) {
      const age = at - link.at;
      if (!paths.includes(path) || age >= REUSE_MS || age < 0 || failed.has(link.url)) {
        kept.delete(path);
        failed.delete(link.url);
      }
    }
    const links = new Map([...kept].map(([path, link]) => [path, link.url]));
    const missing = paths.filter((path) => !links.has(path));
    if (missing.length) {
      for (const [path, url] of await sign(missing)) {
        links.set(path, url);
        kept.set(path, { at, url });
      }
    }
    return links;
  }
}
