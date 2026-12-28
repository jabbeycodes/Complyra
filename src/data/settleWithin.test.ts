import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LoadTimeoutError, settleWithin } from "./settleWithin";

describe("settleWithin (T580)", () => {
  it("passes a prompt answer through", async () => {
    assert.equal(await settleWithin(Promise.resolve(7), 50), 7);
  });
  it("passes a prompt failure through unchanged", async () => {
    await assert.rejects(settleWithin(Promise.reject(new Error("nope")), 50), /nope/);
  });
  it("turns a load that never answers into a plain failure", async () => {
    const never = new Promise<number>(() => {});
    await assert.rejects(settleWithin(never, 20, "Took too long."), (err: unknown) => {
      assert.ok(err instanceof LoadTimeoutError);
      assert.equal((err as Error).message, "Took too long.");
      return true;
    });
  });
});
