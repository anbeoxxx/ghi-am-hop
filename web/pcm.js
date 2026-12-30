// AudioContext resamples input to 16 kHz. Batch 100 ms per message.
class PCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(1600);
    this.n = 0;
    this.port.onmessage = ({ data }) => {
      if (data === "resume") {
        this.paused = false;
        return;
      }
      if (data === "pause") this.paused = true;
      this.flush();
      this.port.postMessage(null);
    };
  }
  flush() {
    if (this.n) this.port.postMessage(this.samples.slice(0, this.n).buffer);
    this.n = 0;
  }
  process(inputs) {
    const mono = inputs[0][0];
    if (mono && !this.paused)
      for (const x of mono) {
        this.samples[this.n++] = Math.max(-32768, Math.min(32767, x * 32768));
        if (this.n === 1600) this.flush();
      }
    return true;
  }
}
registerProcessor("pcm", PCM);
