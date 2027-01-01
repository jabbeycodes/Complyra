/**
 * extract-pcsp page input: validation + limits, model parts in page order,
 * and the "never an empty success" rule for scanned pages.
 *
 * Run: node --import tsx --test supabase/functions/extract-pcsp/pages.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addAttentionItems,
  base64DecodedLength,
  buildDocumentParts,
  MAX_IMAGE_PAGES,
  MAX_PAGE_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  parseDocumentPages,
  type DocumentPage,
} from "./pages.ts";

/** base64 for n decoded bytes (content irrelevant; only the size matters). */
function b64OfBytes(n: number): string {
  return Buffer.alloc(n, 7).toString("base64");
}

const jpeg = (page: number, bytes = 10) => ({ page, kind: "image", mime_type: "image/jpeg", data: b64OfBytes(bytes) });

test("base64DecodedLength matches the real decoded size", () => {
  for (const n of [1, 2, 3, 4, 5, 100, 1001]) {
    assert.equal(base64DecodedLength(b64OfBytes(n)), n);
  }
});

test("parse: a mixed document is accepted in page order", () => {
  const r = parseDocumentPages([
    { page: 1, kind: "text", text: "Typed" },
    jpeg(2),
    { page: 3, kind: "blank" },
    { page: 4, kind: "unreadable" },
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.pages.map((p) => p.kind), ["text", "image", "blank", "unreadable"]);
});

test("parse: malformed input is a 400 with a plain message", () => {
  const cases: Array<[unknown, RegExp]> = [
    [[], /non-empty/],
    ["pages", /non-empty/],
    [[{ page: 2, kind: "text", text: "a" }, { page: 1, kind: "text", text: "b" }], /document order/],
    [[{ page: 1, kind: "text", text: "a" }, { page: 1, kind: "text", text: "b" }], /document order/],
    [[{ page: 0, kind: "text", text: "a" }], /document order/],
    [[{ page: 1, kind: "video" }], /unknown page kind/],
    [[{ page: 1, kind: "text" }], /text is missing/],
    [[{ page: 1, kind: "image", mime_type: "application/pdf", data: "AAAA" }], /JPEG or PNG/],
    [[{ page: 1, kind: "image", mime_type: "image/jpeg", data: "not base64!" }], /base64/],
  ];
  for (const [input, message] of cases) {
    const r = parseDocumentPages(input);
    assert.equal(r.ok, false, JSON.stringify(input));
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.match(r.error, message);
    }
  }
});

test("limits: too many scanned pages is a 413", () => {
  const pages = Array.from({ length: MAX_IMAGE_PAGES + 1 }, (_, i) => jpeg(i + 1));
  const r = parseDocumentPages(pages);
  assert.ok(!r.ok && r.status === 413 && /up to 40 scanned pages/.test(r.error));
  assert.ok(parseDocumentPages(pages.slice(0, MAX_IMAGE_PAGES)).ok);
});

test("limits: one page image over 2 MB is a 413 naming the page", () => {
  const r = parseDocumentPages([{ page: 1, kind: "text", text: "a" }, jpeg(2, MAX_PAGE_IMAGE_BYTES + 1)]);
  assert.ok(!r.ok && r.status === 413 && /Page 2/.test(r.error));
  assert.ok(parseDocumentPages([jpeg(1, MAX_PAGE_IMAGE_BYTES)]).ok);
});

test("limits: page images over 12 MB in total are a 413", () => {
  const per = 1.5 * 1024 * 1024;
  const count = Math.floor(MAX_TOTAL_IMAGE_BYTES / per) + 1;
  const r = parseDocumentPages(Array.from({ length: count }, (_, i) => jpeg(i + 1, per)));
  assert.ok(!r.ok && r.status === 413 && /12 MB in total/.test(r.error));
});

test("parts: text and page images interleave in page order with page markers", () => {
  const pages: DocumentPage[] = [
    { page: 1, kind: "text", text: "Plan effective 2026-01-15." },
    { page: 2, kind: "image", mime_type: "image/jpeg", data: "/9j/AA==" },
    { page: 3, kind: "blank" },
    { page: 4, kind: "unreadable" },
    { page: 5, kind: "text", text: "Signatures." },
  ];
  const doc = buildDocumentParts(pages);
  assert.deepEqual(doc.parts, [
    { text: "[Page 1: typed text]\nPlan effective 2026-01-15." },
    { text: "[Page 2: scanned page image]" },
    { inlineData: { mimeType: "image/jpeg", data: "/9j/AA==" } },
    { text: "[Page 3: blank page]" },
    { text: "[Page 4: could not be read]" },
    { text: "[Page 5: typed text]\nSignatures." },
  ]);
  assert.deepEqual(doc.imagePages, [2]);
  assert.deepEqual(doc.unreadablePages, [4]);
  assert.deepEqual(doc.allPages, [1, 2, 3, 4, 5]);
  assert.equal(doc.textTruncated, false);
});

test("parts: the text cap applies across pages; images still go through", () => {
  const doc = buildDocumentParts(
    [
      { page: 1, kind: "text", text: "a".repeat(8) },
      { page: 2, kind: "text", text: "b".repeat(8) },
      { page: 3, kind: "text", text: "c".repeat(8) },
      { page: 4, kind: "image", mime_type: "image/jpeg", data: "AAAA" },
    ],
    12,
  );
  assert.equal(doc.textTruncated, true);
  assert.equal((doc.parts[0] as { text: string }).text, "[Page 1: typed text]\naaaaaaaa");
  assert.equal((doc.parts[1] as { text: string }).text, "[Page 2: typed text]\nbbbb");
  assert.match((doc.parts[2] as { text: string }).text, /Page 3: typed text not included/);
  assert.deepEqual(doc.imagePages, [4]);
});

test("attention: a scan the model read nothing from is a needs-human-check item, never an empty success", () => {
  const r = addAttentionItems({ imagePages: [1, 2], unreadablePages: [], allPages: [1, 2], modelUnreadable: null, items: [] });
  assert.equal(r.needsAttention, true);
  assert.equal(r.items.length, 1);
  const item = r.items[0] as Record<string, unknown>;
  assert.equal(item.needs_human_check, true);
  assert.equal(item.confidence, 0);
  assert.match(String(item.title), /Manual review required/);
});

test("attention: unreadable pages (browser + model, real page numbers only) add one check item alongside real proposals", () => {
  const proposal = { item_type: "deadline", title: "PCSP annual review due", needs_human_check: false };
  const r = addAttentionItems({
    imagePages: [2, 3],
    unreadablePages: [4],
    allPages: [1, 2, 3, 4],
    modelUnreadable: [3, 99, "2"],
    items: [proposal],
  });
  assert.equal(r.needsAttention, true);
  assert.deepEqual(r.unreadablePages, [3, 4]);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0], proposal);
  const check = r.items[1] as { title: string; needs_human_check: boolean; detail: { unreadable_pages: number[] } };
  assert.equal(check.title, "Check pages 3, 4 — could not be read");
  assert.equal(check.needs_human_check, true);
  assert.deepEqual(check.detail.unreadable_pages, [3, 4]);
});

test("attention: a fully read document is untouched (text-only behavior unchanged)", () => {
  const proposal = { item_type: "deadline" };
  const read = addAttentionItems({ imagePages: [2], unreadablePages: [], allPages: [1, 2], modelUnreadable: [], items: [proposal] });
  assert.deepEqual(read, { items: [proposal], needsAttention: false, unreadablePages: [] });
  const textOnly = addAttentionItems({ imagePages: [], unreadablePages: [], allPages: [], modelUnreadable: undefined, items: [] });
  assert.equal(textOnly.needsAttention, false);
  assert.equal(textOnly.items.length, 0);
});
