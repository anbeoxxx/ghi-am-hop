const name = "X. Quảng Chính.m4a";
function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length);
  h.write(type, 4);
  return Buffer.concat([h, body]);
}
// Synthetic metadata only. Keep mdat before moov to exercise random access.
function sample(version = 0, trackOnly = false) {
  const ftyp = box("ftyp", Buffer.from("M4A \0\0\0\0M4A isommp42"));
  function time(type, scale) {
    const h = Buffer.alloc((type === "mvhd" ? 100 : 24) + 12 * version);
    h[0] = version;
    const offset = version ? 20 : 12;
    h.writeUInt32BE(scale, offset);
    if (version) h.writeBigUInt64BE(BigInt(1954 * scale), offset + 4);
    else h.writeUInt32BE(1954 * scale, offset + 4);
    return box(type, h);
  }
  const entry = Buffer.alloc(28);
  entry.writeUInt16BE(1, 16);
  entry.writeUInt16BE(16, 18);
  entry.writeUInt16BE(48000, 24);
  const stsd = box(
    "stsd",
    Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]),
    box("mp4a", entry),
  );
  const track = box(
    "trak",
    box("mdia", time("mdhd", 48000), box("minf", box("stbl", stsd))),
  );
  const movie = box(
    "moov",
    trackOnly ? Buffer.alloc(0) : time("mvhd", 600),
    track,
  );
  return Buffer.concat([
    ftyp,
    box("mdat", Buffer.alloc(16220039 - ftyp.length - movie.length - 8)),
    movie,
  ]);
}
module.exports = { sample, name };
