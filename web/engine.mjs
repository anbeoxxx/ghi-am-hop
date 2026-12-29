import { getMic, appInput, meter } from "./input.mjs";
import { io, range } from "./store.mjs";
import { call } from "./api.mjs";
import { Queue, shift } from "./model.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function engine({ input, id, onToken, onStatus, onChunk, onLimit }) {
  let mixed,
    stopMeter,
    mic,
    ctx,
    node,
    rec,
    ws,
    ready = false,
    paused = false,
    ending = false,
    closed = false;
  let backoff = 1,
    retry,
    timer,
    keep,
    rotate,
    timeout,
    flushed,
    finish,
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
    if (ending || closed) return;
    clearTimeout(rotate);
    clearTimeout(timeout);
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
  async function connect() {
    onStatus(opened ? "Đang nối lại…" : "Đang kết nối…");
    try {
      const { apiKey, context } = await call("getTempKey");
      if (ending || closed) return;
      const socket = (ws = new WebSocket(
        "wss://stt-rt.soniox.com/transcribe-websocket",
        ["soniox-api-key", apiKey],
      ));
      const offset = queue.rewind();
      timeout = setTimeout(lost, 15000);
      socket.onopen = () => {
        if (ws !== socket) return;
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
        onStatus("Đang ghi");
        pump();
        rotate = setTimeout(() => lost(true), 240 * 60000);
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
          if (ending) finish?.();
          else lost();
        }
      };
      socket.onclose = () => {
        if (ws === socket) {
          if (ending) finish?.();
          else lost();
        }
      };
    } catch {
      lost();
    }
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
        const app = input && (input.id !== "mic" || window.gahCanSwitch === true);
        if (!app) mic = await getMic();
        await ctx.audioWorklet.addModule("./pcm.js");
        node = new AudioWorkletNode(ctx, "pcm", {
          channelCount: 1,
          channelCountMode: "explicit",
          ...(app ? { numberOfOutputs: 0 } : {}),
        });
        node.port.onmessage = ({ data }) => {
          if (!data) return flushed?.();
          queue.push(data);
          pump();
        };
        if (app) mixed = await appInput(ctx, node, input);
        else {
          const src = ctx.createMediaStreamSource(mic);
          src.connect(node).connect(ctx.destination);
          if (input) stopMeter = meter(ctx, src, input.level);
          mic.getAudioTracks()[0].onended = onLimit;
        }
        const mimeType = [
          "audio/webm;codecs=opus",
          "audio/ogg;codecs=opus",
          "audio/mp4",
          "audio/webm",
        ].find((t) => MediaRecorder.isTypeSupported(t));
        if (!mimeType) throw Error("Định dạng không hỗ trợ");
        rec = new MediaRecorder(mixed?.stream ?? mic, {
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
        timer = setInterval(() => {
          if (ready) pump();
          else if (!ws) offline();
        }, 500);
        keep = setInterval(() => {
          if (paused && ready && ws.readyState === 1)
            ws.send(JSON.stringify({ type: "keepalive" }));
        }, 20000);
        connect();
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
      rec.pause();
      paused = true;
      await ctx.suspend();
    },
    async resume() {
      mixed?.pause(false);
      await ctx.resume();
      rec.resume();
      paused = false;
    },
    async stop() {
      ending = true;
      for (const t of [timer, keep, retry, rotate, timeout]) clearTimeout(t);
      const recorded = new Promise((resolve) => {
        if (rec.state === "inactive") resolve();
        else {
          rec.onstop = resolve;
          rec.stop();
        }
      });
      await Promise.race([
        new Promise((resolve) => {
          flushed = resolve;
          node.port.postMessage("flush");
        }),
        sleep(250),
      ]);
      release();
      if (ready && ws.readyState === 1) {
        const done = new Promise((resolve) => (finish = resolve));
        const deadline = Date.now() + 5000;
        while (
          queue.waiting &&
          Date.now() < deadline - 500 &&
          ws.readyState === 1
        ) {
          await pump();
          await sleep(20);
        }
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: "finalize" }));
          ws.send("");
          await Promise.race([done, sleep(Math.max(0, deadline - Date.now()))]);
        }
      }
      closed = true;
      ready = false;
      ws?.close();
      ws = null;
      await recorded;
      await io("pcm", "delete", range(id));
    },
  };
}
