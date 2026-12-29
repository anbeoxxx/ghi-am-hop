// Native packets and Web Audio have independent clocks.
class AppAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = [];
    this.pos = 0;
    this.port.onmessage = ({ data }) => {
      if (typeof data === "string") this.micOnly = data === "mic";
      if (!data || typeof data === "string") {
        this.frames = [];
        this.pos = 0;
        return;
      }
      this.frames.push(data);
      if (this.frames.length > 5) {
        this.frames.splice(0, this.frames.length - 2);
        this.pos = 0;
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0],
      mic = inputs[0][0];
    for (let i = 0; i < out.length; i++) {
      const frame = this.frames[0];
      const app = frame ? frame[this.pos++] / 32768 : 0;
      if (frame && this.pos === frame.length) {
        this.frames.shift();
        this.pos = 0;
      }
      out[i] = this.micOnly
        ? (mic?.[i] ?? 0)
        : mic ? (app + mic[i]) * 0.5 : app;
    }
    return true;
  }
}
registerProcessor("app-audio", AppAudio);
