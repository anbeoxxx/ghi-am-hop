import test from "node:test";
import assert from "node:assert/strict";
import fixture from "../scripts/m4a.cjs";
import { duration } from "../web/duration.mjs";

test("Voice Memos 48 kHz mono, Unicode filename, no audio decoder", async () => {
  const data = fixture.sample();
  for (const type of [
    "",
    "audio/m4a",
    "audio/x-m4a",
    "audio/mp4a-latm",
    "audio/mp4",
    "video/mp4",
  ]) {
    const file = new File([data], fixture.name, { type });
    assert.equal(file.size, 16220039);
    file.arrayBuffer = () => assert.fail("whole file read");
    assert.equal(await duration(file), 1954000);
  }
});
test("64-bit mvhd and mdhd fallback", async () => {
  for (const trackOnly of [false, true])
    assert.equal(
      await duration(new File([fixture.sample(1, trackOnly)], fixture.name)),
      1954000,
    );
});
test("unknown duration allowed, invalid signature rejected", async () => {
  assert.equal(
    await duration(new Blob([fixture.sample().subarray(0, 28)])),
    null,
  );
  await assert.rejects(duration(new Blob(["invalid audio"])), /chữ ký/);
});

test("unknown duration reaches PUT with the current positive-duration contract", async (t) => {
  globalThis.location = { search: "" };
  globalThis.indexedDB = { open: () => ({}) };
  globalThis.AndroidAudio = {};
  const { upload, settings } = await import("../web/api.mjs");
  settings.backend = [
    "https://script.google.com",
    "macros",
    "s",
    "mock",
    "exec",
  ].join("/");
  settings.code = "mock";
  const blob = new Blob([fixture.sample().subarray(0, 28)]);
  const requests = [],
    sent = [];
  globalThis.XMLHttpRequest = class {
    upload = {};
    open(method) {
      this.method = method;
    }
    setRequestHeader() {}
    send(body) {
      requests.push({ method: this.method, body });
      this.upload.onprogress({ loaded: body.size / 2 });
      this.status = 200;
      this.responseText = JSON.stringify({ id: "done" });
      this.onload();
    }
  };
  t.after(() => delete globalThis.XMLHttpRequest);
  t.mock.method(globalThis, "fetch", async (_, req) => {
    requests.push(req);
    return Response.json(
      req.method === "POST" ? { ok: true, sessionId: "mock" } : { id: "done" },
    );
  });
  assert.equal(
    await upload(
      { type: "upload", ext: "m4a", durationMs: null },
      blob,
      (_, p) => sent.push(p),
    ),
    "done",
  );
  assert.equal(JSON.parse(requests[0].body).durationMs, 1);
  assert.deepEqual(sent, [0, 50]);
  assert.equal(requests[1].method, "PUT");
  assert.deepEqual(await requests[1].body.bytes(), await blob.bytes());
});
