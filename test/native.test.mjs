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

test("stop releases UI even when every read fails", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const commands = [];
  const engine = nativeEngine(
    { id: "meeting", onStatus() {} },
    async (cmd) => {
      commands.push(cmd);
      if (cmd === "read") throw Error("Android");
    },
  );
  await engine.start();
  const done = engine.stop();
  t.mock.timers.tick(8000);
  await done;
  engine.detach();
  assert.ok(commands.includes("stop"));
});
