// Vendored mediabunny@1.66.7 dist/bundles/mediabunny.min.mjs (MPL-2.0)
// Source: https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.7.tgz
export const limit = 49_000_000;
export const fallback =
  "Tệp quá lớn cho trình duyệt - dùng app trên máy tính bảng hoặc cắt tệp";

export function plan(size, ms) {
  if (!(ms > 0 && ms <= 18_000_000)) throw Error("Tệp dài quá 300 phút.");
  if (size < limit) return null;
  const bitrate = ms > 14_400_000 ? 20000 : 24000;
  return { bitrate, mb: Math.ceil((((ms * bitrate) / 8000) * 1.04) / 1e6) };
}

export async function compress(file, bitrate, progress) {
  const {
    Input,
    BlobSource,
    ALL_FORMATS,
    Output,
    OggOutputFormat,
    BufferTarget,
    Conversion,
  } = await import("./mediabunny.min.mjs");
  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  try {
    const target = new BufferTarget();
    const output = new Output({ format: new OggOutputFormat(), target });
    const job = await Conversion.init({
      input,
      output,
      tracks: "primary",
      tags: {},
      video: { discard: true },
      audio: {
        codec: "opus",
        bitrate,
        numberOfChannels: 1,
        sampleRate: 48000,
        forceTranscode: true,
      },
    });
    if (!job.isValid) throw Error(fallback);
    job.onProgress = (value) => progress(Math.floor(value * 100));
    await job.execute();
    if (!target.buffer?.byteLength) throw Error(fallback);
    return new Blob([target.buffer], { type: "audio/ogg" });
  } finally {
    input.dispose();
  }
}
