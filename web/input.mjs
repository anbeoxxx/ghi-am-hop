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
    version = 0,
    paused = false;
  function detach() {
    src?.disconnect();
    mic?.getTracks().forEach((t) => t.stop());
    src = mic = null;
  }
  async function setMic(on) {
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
      }
    }
  }
  function receive({ data }) {
    if (paused || typeof data?.pcm !== "string") return;
    const bytes = Uint8Array.from(atob(data.pcm), (c) => c.charCodeAt(0));
    const samples = new Int16Array(bytes.buffer);
    let peak = 0;
    for (const x of samples) peak = Math.max(peak, Math.abs(x));
    input.level(peak / 32768);
    mix.port.postMessage(samples, [samples.buffer]);
  }
  channel.addEventListener("message", receive);
  channel.postMessage(input.id === "all" ? "gah:all" : "gah:app:" + input.id);
  if (input.mic) void setMic(true);
  return {
    stream: dest.stream,
    setMic,
    pause(value) {
      paused = value;
      mix.port.postMessage(null);
    },
    close() {
      version++;
      detach();
      channel.removeEventListener("message", receive);
      channel.postMessage("gah:stop");
      dest.stream.getTracks().forEach((t) => t.stop());
      mix.disconnect();
    },
  };
}
