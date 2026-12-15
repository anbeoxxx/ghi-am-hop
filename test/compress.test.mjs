import test from "node:test";
import assert from "node:assert/strict";
import { plan } from "../web/compress.mjs";

test("preserve small files, compress starting at 49 decimal MB", () => {
  assert.equal(plan(48999999, 7200000), null);
  assert.deepEqual(plan(49000000, 7200000), { bitrate: 24000, mb: 23 });
  assert.deepEqual(plan(288000000, 18000000), { bitrate: 20000, mb: 47 });
  assert.throws(() => plan(1000, 18000001), /300/);
});
