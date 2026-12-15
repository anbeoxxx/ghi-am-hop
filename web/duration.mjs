// AMR storage frames each carry 20 ms. Desktop Chrome lacks an AMR decoder.
function amrDuration(bytes) {
  const header = new TextDecoder().decode(bytes.subarray(0, 9));
  const wide = header === "#!AMR-WB\n";
  if (!wide && !header.startsWith("#!AMR\n")) return 0;
  const sizes = wide
    ? [18, 24, 33, 37, 41, 47, 51, 59, 61, 6]
    : [13, 14, 16, 18, 20, 21, 27, 32, 6];
  let pos = wide ? 9 : 6,
    ms = 0;
  while (pos < bytes.length) {
    const mode = (bytes[pos] >> 3) & 15;
    const size = sizes[mode] || (mode === 15 || (wide && mode === 14) ? 1 : 0);
    if (!size || bytes[pos] & 0x83) return 0;
    pos += size;
    ms += 20;
  }
  return pos === bytes.length ? ms : 0;
}

const ascii = (bytes) => String.fromCharCode(...bytes);
const read = async (file, start, length) =>
  new Uint8Array(await file.slice(start, start + length).arrayBuffer());

// Skip mdat even when the movie box follows the entire recording.
export async function mp4Duration(file) {
  let budget = 512;
  async function scan(start, end, path) {
    for (let p = start; p + 8 <= end && budget-- > 0;) {
      const bytes = await read(file, p, Math.min(48, end - p));
      const view = new DataView(bytes.buffer);
      const type = ascii(bytes.subarray(4, 8));
      let size = view.getUint32(0) || end - p;
      const header = size === 1 ? 16 : 8;
      if (header === 16) {
        if (bytes.length < 16) return null;
        size = Number(view.getBigUint64(8));
      }
      if (size < header || size > end - p) return null;
      if (path[0].includes(type)) {
        if (path.length > 1) {
          const ms = await scan(p + header, p + size, path.slice(1));
          if (ms) return ms;
        } else {
          const version = bytes[header];
          const off = header + (version === 1 ? 20 : 12);
          if (version <= 1 && off + (version ? 12 : 8) <= size) {
            const scale = view.getUint32(off);
            const ticks = version
              ? view.getBigUint64(off + 4)
              : BigInt(view.getUint32(off + 4));
            if (
              scale &&
              ticks &&
              ticks !== (version ? 0xffffffffffffffffn : 0xffffffffn)
            )
              return Math.ceil((Number(ticks) * 1000) / scale);
          }
        }
      }
      p += size;
    }
    return null;
  }
  return (
    (await scan(0, file.size, [["moov"], ["mvhd"]])) ??
    (await scan(0, file.size, [["moov"], ["trak"], ["mdia"], ["mdhd"]]))
  );
}

async function metadata(file) {
  const player = new Audio();
  const url = URL.createObjectURL(file);
  let timer;
  try {
    return await new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 5000);
      player.onerror = () => resolve(null);
      player.onloadedmetadata = () => {
        const s = player.duration;
        resolve(Number.isFinite(s) && s > 0 ? Math.ceil(s * 1000) : null);
      };
      player.preload = "metadata";
      player.src = url;
    });
  } finally {
    clearTimeout(timer);
    player.onerror = player.onloadedmetadata = null;
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
  }
}

export async function duration(file) {
  const bytes = await read(file, 0, 16);
  const h = ascii(bytes);
  const mp4 = /^(ftyp|moov|mdat|free|wide|skip)$/.test(h.slice(4, 8));
  const amr = /^#!AMR(-WB)?\n/.test(h);
  if (
    !mp4 &&
    !amr &&
    !/^(ID3|ADIF|OggS|fLaC|\x1a\x45\xdf\xa3)/.test(h) &&
    !(h.startsWith("RIFF") && h.slice(8, 12) === "WAVE") &&
    !(bytes[0] === 255 && (bytes[1] & 224) === 224)
  )
    throw Error(
      "Không nhận ra chữ ký âm thanh. Chọn M4A, MP4, AAC, MP3, WAV, OGG, Opus, WebM, AMR hoặc FLAC.",
    );
  let ms = mp4 ? await mp4Duration(file).catch(() => null) : null;
  if (amr) ms = amrDuration(new Uint8Array(await file.arrayBuffer()));
  return ms || (await metadata(file).catch(() => null));
}
