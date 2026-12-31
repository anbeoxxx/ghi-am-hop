import { getMic, appInput, meter } from "./input.mjs";
import { io, range } from "./store.mjs";
import { call } from "./api.mjs";
import { Queue, shift } from "./model.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function meeting({ id, onStatus, onChunk, onLimit, onToken }, stream, paused) {
  let rec,
    ws,
    ready = false,
    ending = false,
    closed = false;
  let backoff = 1,
    retry,
    timer,
    keep,
    rotate,
    timeout,
    finish,
    connected,
    connection,
    draining = false,
    opened = false,
    pumping = false;
  const queue = new Queue((op, t, data) =>
    io("pcm", op, ...(op === "put" ? [data, [id, t]] : [[id, t]])).catch(() => {
      onStatus("Lỗi bộ nhớ PCM");
      onLimit();
    }),
  );
  function offline() {
    onStatus(
      "Mất mạng · đang giữ " + Math.ceil(queue.waiting / 6000) / 10 + " phút",
    );
  }
  function lost(planned = false) {
    if (ending || closed) {
      connected?.();
      finish?.();
      return;
    }
    clearTimeout(rotate);
    clearTimeout(timeout);
    connected?.();
    ready = false;
    const old = ws;
    ws = null;
    old?.close();
    queue.rewind();
    onToken([]);
    offline();
    clearTimeout(retry);
    retry = setTimeout(connect, planned === true ? 0 : backoff * 1000);
    backoff = Math.min(30, backoff * 2);
  }
  async function pump() {
    if (pumping || !ready || (paused && !ending)) return;
    pumping = true;
    const socket = ws;
    try {
      while (
        (!paused || ending) &&
        ready &&
        socket === ws &&
        socket.bufferedAmount < 128000 &&
        (await queue.send(
          socket,
          () => ready && socket === ws && (!paused || ending),
        ))
      ) {}
    } catch {
      lost();
    } finally {
      pumping = false;
    }
  }
  async function connect(key) {
    connection = new Promise((resolve) => {
      connected = resolve;
    });
    onStatus(opened ? "Đang nối lại…" : "Đang kết nối…");
    try {
      const { apiKey, context } = await (key ?? call("getTempKey"));
      if ((ending && !draining) || closed) return;
      if (!apiKey) throw Error("Key");
      const socket = (ws = new WebSocket(
        "wss://stt-rt.soniox.com/transcribe-websocket",
        ["soniox-api-key", apiKey],
      ));
      const offset = queue.rewind();
      timeout = setTimeout(lost, 15000);
      socket.onopen = () => {
        if (ws !== socket || (ending && !draining)) return;
        clearTimeout(timeout);
        socket.send(
          JSON.stringify({
            model: "stt-rt-v6",
            audio_format: "pcm_s16le",
            sample_rate: 16000,
            num_channels: 1,
            language_hints: ["vi", "en"],
            enable_speaker_diarization: true,
            context,
          }),
        );
        if (opened || backoff > 1)
          onToken([
            {
              text: "Nối lại",
              reconnect: true,
              is_final: true,
              start_ms: offset,
            },
          ]);
        opened = ready = true;
        connected();
        onStatus("Đang ghi");
        pump();
        if (!ending) rotate = setTimeout(() => lost(true), 240 * 60000);
      };
      socket.onmessage = (e) => {
        if (ws !== socket) return;
        const m = JSON.parse(e.data);
        if (m.error_code || m.error) {
          lost();
          return;
        }
        backoff = 1;
        if (m.final_audio_proc_ms != null)
          queue.ack(offset + m.final_audio_proc_ms);
        if (m.tokens) onToken(shift(m.tokens, offset));
        if (m.finished) {
          if (ending) {
            connected();
            finish?.();
          } else lost();
        }
      };
      socket.onclose = () => {
        if (ws === socket) {
          lost();
        }
      };
    } catch {
      lost();
    }
  }

  return {
    push(data) {
      queue.push(data);
      pump();
    },
    pause() {
      rec.pause();
      paused = true;
    },
    resume() {
      rec.resume();
      paused = false;
    },
    start() {
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/ogg;codecs=opus",
        "audio/mp4",
        "audio/webm",
      ].find((t) => MediaRecorder.isTypeSupported(t));
      if (!mimeType) throw Error("Định dạng không hỗ trợ");
      rec = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 20000,
      });
      rec.ondataavailable = (e) => {
        if (e.data.size)
          onChunk(
            e.data,
            mimeType.includes("mp4")
              ? "m4a"
              : mimeType.includes("ogg")
                ? "ogg"
                : "webm",
          );
      };
      rec.onerror = onLimit;

      rec.start(10000);

      if (paused) rec.pause();
    },
    checkpoint() {
      if (rec.state === "recording") rec.requestData?.();
    },
    get failed() {
      return rec.state === "inactive";
    },
    discard() {
      if (!rec) return;
      rec.ondataavailable = rec.onerror = null;
      if (rec.state !== "inactive") rec.stop();
    },
    connect(key) {
      timer = setInterval(() => {
        if (ready) pump();
        else if (!ws) offline();
      }, 500);
      keep = setInterval(() => {
        if (paused && ready && ws.readyState === 1)
          ws.send(JSON.stringify({ type: "keepalive" }));
      }, 20000);

      connect(key);
    },
    async stop(budget, flush) {
      ending = true;
      draining = !flush;
      const deadline = Date.now() + budget;
      for (const t of [timer, keep, retry, rotate, timeout]) clearTimeout(t);
      const recorded = new Promise((resolve) => {
        if (rec.state === "inactive") resolve();
        else {
          rec.onstop = resolve;
          rec.stop();
        }
      });

      await flush?.();
      try {
        if (draining && !ready && connection)
          await Promise.race([connection, sleep(budget)]);
        if (ready && ws.readyState === 1) {
          const done = new Promise((resolve) => (finish = resolve));

          while (
            queue.waiting &&
            Date.now() < deadline - 500 &&
            ws.readyState === 1
          ) {
            await pump();
            await sleep(20);
          }
          if (ws.readyState === 1) {
            try {
              ws.send(JSON.stringify({ type: "finalize" }));
              ws.send("");
            } catch {
              finish();
            }
            await Promise.race([
              done,
              sleep(Math.max(0, deadline - Date.now())),
            ]);
          }
        }
      } finally {
        clearTimeout(timeout);
        closed = true;
        ready = false;
        ws?.close();
        ws = null;
        await recorded;
        await io("pcm", "delete", range(id));
      }
    },
  };
}

export function engine(options) {
  const { input } = options;
  let mixed,
    stopMeter,
    mic,
    ctx,
    node,
    current,
    paused = false,
    prepared,
    preparedAt;
  const stream = () => mixed?.stream ?? mic;
  // A timed-out marker must never satisfy the next flush.
  const markers = [];
  let route = (data) => current.push(data);
  function flush(change = () => {}, command = "flush", timeout = 350) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        marker.run = () => {};
        reject(Error("PCM flush"));
      }, timeout);
      const marker = {
        run() {
          clearTimeout(timer);
          change();
          resolve();
        },
      };
      markers.push(marker);
      node.port.postMessage(command);
    });
  }
  function release() {
    mixed?.close();
    stopMeter?.();
    mic?.getTracks().forEach((t) => t.stop());
    ctx?.close();
  }
  return {
    async start() {
      try {
        ctx = new AudioContext({ sampleRate: 16000 });
        await ctx.resume();
        const app =
          input && (input.id !== "mic" || window.gahCanSwitch === true);
        if (!app) mic = await getMic();
        await ctx.audioWorklet.addModule("./pcm.js");
        node = new AudioWorkletNode(ctx, "pcm", {
          channelCount: 1,
          channelCountMode: "explicit",
          ...(app ? { numberOfOutputs: 0 } : {}),
        });

        node.port.onmessage = ({ data }) =>
          data ? route(data) : markers.shift()?.run();
        if (app) mixed = await appInput(ctx, node, input);
        else {
          const src = ctx.createMediaStreamSource(mic);
          src.connect(node).connect(ctx.destination);
          if (input) stopMeter = meter(ctx, src, input.level);
          mic.getAudioTracks()[0].onended = () => options.onLimit();
        }

        current = meeting(options, stream(), false);
        current.start();
        current.connect();
      } catch (e) {
        release();
        throw e;
      }
    },
    setSource(id) {
      if (!window.gahCanSwitch) return false;
      return mixed?.setSource(id) ?? false;
    },
    setMic(on) {
      return mixed?.setMic(on);
    },
    async pause() {
      mixed?.pause(true);
      current.pause();
      paused = true;
      await flush(undefined, "pause").catch(() => {});
      await ctx.suspend();
    },
    async resume() {
      node.port.postMessage("resume");
      mixed?.pause(false);
      await ctx.resume();
      current.resume();
      paused = false;
    },
    prepareCut() {
      if (prepared && Date.now() - preparedAt < 90000) return;
      preparedAt = Date.now();
      prepared = temporaryKey();
      prepared.catch(() => {});
    },
    async cut(next, storage) {
      const key =
        prepared && Date.now() - preparedAt < 90000 ? prepared : temporaryKey();
      prepared = null;
      key.catch(() => {});
      const old = current,
        buffer = [];
      let candidate,
        aborted = false;
      try {
        candidate = meeting(next, stream(), paused);
        candidate.start();
        const boundary = paused
          ? Promise.resolve()
          : flush(() => {
              if (!aborted) route = (data) => buffer.push(data);
            }, "flush", 2000);
        // Keep recording both streams during local checks. Slow network
        // requests continue on the new queue once the overlap expires.
        await Promise.race([
          Promise.all([
            boundary,
            storage,
            Promise.race([key, sleep(380)]),
            sleep(paused ? 0 : 180),
          ]),
          sleep(2500).then(() => {
            throw Error("Cut timeout");
          }),
        ]);
        if (candidate.failed) throw Error("MediaRecorder");
        candidate.checkpoint();
      } catch (e) {
        aborted = true;
        route = (data) => current.push(data);
        for (const data of buffer) old.push(data);
        candidate?.discard();
        throw e;
      }
      current = candidate;
      options = next;
      route = (data) => current.push(data);
      for (const data of buffer) current.push(data);
      current.connect(key);
      return { finished: old.stop(30000) };
    },
    stop() {
      return current.stop(5000, async () => {
        if (!paused) await flush().catch(() => {});
        release();
      });
    },
  };
}
function temporaryKey() {
  return call("getTempKey").then(
    (result) => {
      if (!result.apiKey) throw Error("Key");
      return result;
    },
    (error) => {
      if (
        error instanceof TypeError ||
        error.name === "TimeoutError" ||
        !navigator.onLine
      )
        return null;
      throw error;
    },
  );
}
