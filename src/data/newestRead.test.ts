import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useNewestRead } from "./newestRead";

describe("reads of one screen that overlap", () => {
  let reads: ReturnType<typeof useNewestRead>;
  beforeEach(() => {
    renderToStaticMarkup(createElement(() => {
      reads = useNewestRead();
      return null;
    }));
  });

  test("an older answer never replaces a newer one", () => {
    const older = reads.start();
    const newer = reads.start();
    assert.equal(newer(), true);
    assert.equal(older(), false);
  });

  test("an error that was shown keeps an older answer out", () => {
    const older = reads.start();
    const failed = reads.start();
    assert.equal(failed(), true, "the error is shown");
    assert.equal(older(), false);
  });

  test("a quiet read that fails makes no check, and the read before it still lands", () => {
    const first = reads.start();
    reads.start();
    assert.equal(first(), true);
  });

  test("nothing on its way for the last record lands on the next one", () => {
    const last = reads.start();
    reads.drop();
    assert.equal(last(), false);
    assert.equal(reads.start()(), true);
  });
});
