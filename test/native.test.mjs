import test from "node:test";
import assert from "node:assert/strict";
import { bridge, nativeEngine } from "../web/native.mjs";

test("native restores pages and waits for final tokens after stop", async () => {
  const seen = [],
    commands = [];
  let done = false;
  const port = {
    postMessage(payload) {
      const { cmd, id, offset } = JSON.parse(payload);
      commands.push(cmd);
      if (cmd === "stop") done = true;
      const snapshot = {
        id,
        active: !done,
        offset: offset + 1,
        more: offset === 0,
        tokens: [{ text: String(offset) }],
        status: "ok",
      };
      queueMicrotask(() => port.onmessage({ data: JSON.stringify(snapshot) }));
    },
  };
  let ready;
  const restored = new Promise((resolve) => {
    ready = resolve;
  });
  const engine = nativeEngine(
    {
      id: "meeting",
      onState: ready,
      onStatus() {},
      onToken(tokens) {
        seen.push(tokens[0].text);
      },
    },
    bridge(port),
  );
  await engine.start();
  await restored;
  await engine.pause();
  await engine.resume();
  await engine.stop();
  engine.detach();
  assert.deepEqual(seen, ["0", "1", "2"]);
  assert.deepEqual(commands, [
    "read",
    "read",
    "pause",
    "resume",
    "stop",
    "read",
  ]);
});
