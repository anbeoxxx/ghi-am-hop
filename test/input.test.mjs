import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { appInput } from "../web/input.mjs";

function processor() {
  let mix;
  vm.runInNewContext(
    readFileSync(new URL("../web/app-audio.js", import.meta.url), "utf8"),
    {
      AudioWorkletProcessor: class {
        port = {};
      },
      registerProcessor(name, C) {
        mix = new C();
      },
    },
  );
  return {
    send(...data) {
      mix.port.onmessage({ data });
    },
    read(n, mic) {
      const out = new Float32Array(n);
      mix.process([[mic]], [[out]]);
      return [...out];
    },
  };
}
test("app clock continues through silence, mixes mono and drops excess backlog", () => {
  const p = processor();
  assert.deepEqual(p.read(3), [0, 0, 0]);
  p.send(16384, -32768);
  assert.deepEqual(p.read(3), [0.5, -1, 0]);
  p.send(16384, -32768);
  assert.deepEqual(p.read(3, [1, -1, 1]), [0.75, -1, 0.5]);
  for (let i = 1; i <= 6; i++) p.send(i * 1024);
  assert.deepEqual(p.read(3), [5 / 32, 6 / 32, 0]);
});
test("app alone never requests microphone; real track stops on toggle and on late grants", async (t) => {
  const commands = [],
    tracks = [];
  let denied = false,
    errors = 0;
  const port = new EventTarget();
  port.postMessage = (v) => commands.push(v);
  const node = { connect() {}, disconnect() {}, port: { postMessage() {} } };
  const ctx = {
    audioWorklet: { async addModule() {} },
    createMediaStreamDestination: () => ({
      ...node,
      stream: { getTracks: () => [] },
    }),
    createMediaStreamSource: () => node,
  };
  globalThis.AudioWorkletNode = class {
    constructor() {
      return node;
    }
  };
  t.after(() => {
    delete globalThis.AudioWorkletNode;
    delete navigator.mediaDevices;
  });
  navigator.mediaDevices = {
    async getUserMedia(opts) {
      assert.deepEqual(opts.audio, {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      });
      if (denied) throw Error();
      const track = {
        stop() {
          this.stopped = true;
        },
      };
      tracks.push(track);
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  };
  const audio = await appInput(
    ctx,
    node,
    {
      id: "all",
      mic: false,
      micError() {
        errors++;
      },
    },
    port,
  );
  assert.equal(tracks.length, 0);
  await audio.setMic(true);
  await audio.setMic(false);
  assert(tracks[0].stopped);
  const late = audio.setMic(true);
  await audio.setMic(false);
  await late;
  assert(tracks[1].stopped);
  await audio.setMic(true);
  tracks[2].onended();
  denied = true;
  await audio.setMic(true);
  assert.equal(errors, 2);
  assert.deepEqual(commands, ["gah:all"]);
  audio.close();
  assert.deepEqual(commands, ["gah:all", "gah:stop"]);
});
