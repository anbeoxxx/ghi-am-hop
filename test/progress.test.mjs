import test from "node:test";
import assert from "node:assert/strict";
import { stage, needsFinalize } from "../web/model.mjs";
test("Drive readback resumes interrupted finalize without resending audio", () => {
  const s = { status: "uploading", sessionId: "demo", audio: "drive" };
  assert.equal(needsFinalize(s), true);
  assert.equal(stage(s)[0], "Đã tải lên Drive");
  for (const status of ["pending", "failed", "completed", "submitting"])
    assert.equal(needsFinalize({ ...s, status }), false);
  assert.equal(needsFinalize({ ...s, standard: "txt" }), false);
});
test("estimated time never completes a real job", () => {
  const s = { status: "pending", durationMs: 1200000 };
  assert.equal(stage(s, 0, 60000)[1], 50);
  assert.equal(stage(s, 0, 180000)[1], 95);
  assert.equal(stage({ ...s, standard: "txt" }, 0, 1)[0], "Xong");
});
