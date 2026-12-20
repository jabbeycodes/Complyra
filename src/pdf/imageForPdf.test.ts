import { test } from "node:test";
import assert from "node:assert/strict";
import { imageDataUrlForPdf } from "./imageForPdf";

/** T546: images for printed PDFs — embeddable formats pass, the rest is redrawn, failures never block. */

const PNG = "data:image/png;base64,iVBORw0KGgo=";

const respond = (body: Blob, ok = true) =>
  (async () => ({ ok, blob: async () => body })) as unknown as typeof fetch;

test("an embeddable data URL is used as it is", async () => {
  let fetched = false;
  const out = await imageDataUrlForPdf(PNG, {
    fetchImpl: (async () => {
      fetched = true;
      throw new Error("no");
    }) as unknown as typeof fetch,
  });
  assert.equal(out, PNG);
  assert.equal(fetched, false);
});

test("a signed storage URL holding a JPEG becomes a JPEG data URL", async () => {
  const out = await imageDataUrlForPdf("https://storage.example/photo.jpg?token=x", {
    fetchImpl: respond(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" })),
  });
  assert.equal(out, "data:image/jpeg;base64,/9j/");
});

test("a WebP photo is redrawn (color JPEG), not dropped", async () => {
  const out = await imageDataUrlForPdf("https://storage.example/photo.webp", {
    fetchImpl: respond(new Blob(["webp"], { type: "image/webp" })),
    toJpeg: async (blob) => (blob.type === "image/webp" ? "data:image/jpeg;base64,REDRAWN" : null),
  });
  assert.equal(out, "data:image/jpeg;base64,REDRAWN");
});

test("missing, failed or unreadable images give null instead of throwing", async () => {
  assert.equal(await imageDataUrlForPdf(null), null);
  assert.equal(await imageDataUrlForPdf("  "), null);
  assert.equal(
    await imageDataUrlForPdf("https://x/y", { fetchImpl: respond(new Blob([]), false) }),
    null,
  );
  assert.equal(
    await imageDataUrlForPdf("https://x/y", {
      fetchImpl: (async () => {
        throw new TypeError("Load failed");
      }) as unknown as typeof fetch,
    }),
    null,
  );
});
