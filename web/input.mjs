export const getMic = () =>
  navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
  });

export function meter(ctx, src, onLevel) {
  const analyser = ctx.createAnalyser();
  src.connect(analyser);
  const values = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(values);
    let peak = 0;
    for (const x of values) peak = Math.max(peak, Math.abs(x));
    onLevel(peak);
  }, 200);
  return () => {
    clearInterval(timer);
    src.disconnect(analyser);
    onLevel(0);
  };
}

export async function appInput(
  ctx,
  pcm,
  input,
  channel = window.chrome.webview,
) {
  await ctx.audioWorklet.addModule("./app-audio.js");
  const mix = new AudioWorkletNode(ctx, "app-audio", {
    channelCount: 1,
    channelCountMode: "explicit",
    outputChannelCount: [1],
  });
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = 1;
  mix.connect(dest);
  mix.connect(pcm);
  let mic,
    src,
    current,
    stopMeter,
    closed = false,
    version = 0,
    paused = false;
  function detach() {
    stopMeter?.();
    stopMeter = null;
    src?.disconnect();
    mic?.getTracks().forEach((t) => t.stop());
    src = mic = null;
  }
  async function setMic(on) {
    if (closed) return;
    input.mic = on;
    if (on && mic) return;
    const token = ++version;
    detach();
    if (!on) return;
    try {
      const stream = await getMic();
      if (token !== version) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mic = stream;
      src = ctx.createMediaStreamSource(mic);
      src.connect(mix);
      if (current === "mic") stopMeter = meter(ctx, src, input.level);
      mic.getAudioTracks()[0].onended = () => {
        if (token === version) {
          detach();
          input.micError();
        }
      };
    } catch {
      if (token === version) {
        detach();
        input.micError();
        if (current === "mic") throw Error("Microphone unavailable");
      }
    }
  }
  function receive({ data }) {
    if (current === "mic" || (data?.source && data.source !== current)) return;
    if (paused || typeof data?.pcm !== "string") return;
    const bytes = Uint8Array.from(atob(data.pcm), (c) => c.charCodeAt(0));
    const samples = new Int16Array(bytes.buffer);
    let peak = 0;
    for (const x of samples) peak = Math.max(peak, Math.abs(x));
    input.level(peak / 32768);
    mix.port.postMessage(samples, [samples.buffer]);
  }
  channel.addEventListener("message", receive);
  async function setSource(id) {
    if (closed || typeof id !== "string") return false;
    // Windows MMDevice IDs may be passed directly from devices[].id.
    if (id.startsWith("{")) id = "device:" + id;
    if (!/^(mic|all|device:.+|[^/:]+\.exe)$/.test(id)) return false;
    if (current === id && (id !== "mic" || mic)) return true;
    const previous = current;
    // Keep the previous capture running until microphone permission succeeds.
    if (previous && id === "mic" && !mic) {
      await setMic(true);
      if (!mic || closed) return false;
    }
    const command = id === "mic" || id === "all" || id.startsWith("device:") ? id : "app:" + id;
    if (previous || id !== "mic") channel.postMessage("gah:" + command);
    current = id;
    input.id = id;
    mix.port.postMessage(id === "mic" ? "mic" : "app");
    input.level?.(0);
    if (id === "mic") {
      if (mic) stopMeter = meter(ctx, src, input.level);
      else await setMic(true);
    } else {
      if (previous === "mic") void setMic(false);
      if (!previous && input.mic) void setMic(true);
    }
    return !closed && current === id;
  }
  const audio = {
    stream: dest.stream,
    setMic,
    setSource,
    pause(value) {
      paused = value;
      mix.port.postMessage(null);
    },
    close() {
      closed = true;
      version++;
      detach();
      channel.removeEventListener("message", receive);
      channel.postMessage("gah:stop");
      dest.stream.getTracks().forEach((t) => t.stop());
      mix.disconnect();
    },
  };
  try {
    await setSource(input.id);
    return audio;
  } catch (error) {
    audio.close();
    throw error;
  }
}
