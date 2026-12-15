import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Queue, shift, state } from "../web/model.mjs";
import { uniqueBase, transcript } from "../web/core.mjs";
const startedAt = "2026-12-14T17:15:00Z";
test("shared formatter stays identical to backend", () => {
  const src = (p) =>
    readFileSync(new URL(p, import.meta.url), "utf8").replaceAll("\r", "");
  assert.equal(
    src("../apps-script/Core.js").split("if (typeof module")[0],
    src("../web/core.mjs").split("export {")[0],
  );
  const result = transcript(
    { title: "Họp", startedAt },
    [
      { text: " A", speaker: 1, is_final: true },
      { text: "Nối lại", reconnect: true, start_ms: 60000 },
      { text: " B", speaker: 1, start_ms: 61000 },
      { text: " draft", is_final: false },
    ],
    true,
  );
  assert.match(result, /Số người nói: 1/);
  assert.match(
    result,
    /Speaker 1: A\n--- Nối lại lúc 1:00 ---\n\[1:01\] Speaker 1: B\n$/,
  );
});
test("Vietnamese file base uses VN date, sanitized and deduplicated", () => {
  assert.equal(
    uniqueBase("Họp/a", startedAt, new Set(["20261215 Họpa"])),
    "20261215 Họpa - 2",
  );
});
test("spill, replay unacknowledged frames in order and offset timestamps", async () => {
  const disk = new Map(),
    out = [];
  const q = new Queue(
    async (op, k, v) => (op === "put" ? disk.set(k, v) : disk[op](k)),
    1,
  );
  for (const i of [1, 2, 3]) await q.push(new Uint8Array(3200).fill(i));
  const send = () => q.send({ send: (d) => out.push(d[0]) }, () => true);
  await send();
  await send();
  q.ack(100);
  const offset = q.rewind();
  assert.equal(offset, 100);
  assert.equal(q.waiting, 200);
  while (await send()) {}
  assert.deepEqual(out, [1, 2, 2, 3]);
  assert.deepEqual(
    shift([{ start_ms: 21, end_ms: 90 }, { text: "<fin>" }], offset),
    [{ start_ms: 121, end_ms: 190 }],
  );
  q.ack(300);
  assert.equal(disk.size, 0);
});
test("local and server lifecycle", () => {
  assert.deepEqual(
    [
      { recording: true },
      {},
      { status: "pending" },
      { status: "failed" },
      { standard: "id" },
    ].map(state),
    [
      "Đang ghi dở",
      "Chờ tải lên",
      "Đang xử lý bản chuẩn",
      "Lỗi",
      "Bản chuẩn sẵn sàng",
    ],
  );
});
