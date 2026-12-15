import { call, upload, settings } from "./api.mjs";
import { cleanTitle, uniqueBase, stamp, vietnam } from "./core.mjs";
import { mock } from "./store.mjs";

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

async function duration(file) {
  if (/\.amr$/i.test(file.name)) {
    const ms = amrDuration(new Uint8Array(await file.arrayBuffer()));
    if (!ms) throw Error("Tệp AMR không hợp lệ.");
    if (ms > 18000000) throw Error("Tệp dài quá 300 phút.");
    return ms;
  }
  const player = new Audio();
  const url = URL.createObjectURL(file);
  let timer;
  try {
    const seconds = await new Promise((resolve, reject) => {
      const fail = () =>
        reject(
          Error(
            "Không đọc được âm thanh. Hãy chọn tệp âm thanh hợp lệ hoặc chuyển sang M4A, MP3 hay WAV.",
          ),
        );
      timer = setTimeout(fail, 15000);
      player.onerror = fail;
      player.muted = true;
      player.onloadedmetadata = () => {
        if (player.duration === Infinity) player.currentTime = 1e9;
      };
      player.onseeked = () => {
        if (player.currentTime > 0) player.currentTime = 0;
      };
      player.ontimeupdate = () => {
        if (
          !Number.isFinite(player.duration) ||
          player.duration <= 0 ||
          player.seeking
        )
          return;
        if (
          player.audioTracks?.length ||
          player.webkitAudioDecodedByteCount > 0 ||
          (!("webkitAudioDecodedByteCount" in player) &&
            !player.audioTracks &&
            !player.videoWidth)
        )
          resolve(player.duration);
        else if (player.currentTime > 1 || player.ended) fail();
      };
      player.src = url;
      player.play().catch(fail);
    });
    if (seconds > 18000)
      throw Error("Tệp dài quá 300 phút. Hãy chia thành các phần ngắn hơn.");
    return Math.ceil(seconds * 1000);
  } finally {
    clearTimeout(timer);
    player.pause();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
  }
}

export function setupImport($, refresh) {
  const rows = new Set();
  const fileInput = $("source"),
    dialog = $("importAudio"),
    error = $("importError");
  const name = $("meetingName"),
    date = $("meetingDate"),
    pick = $("pick");
  let selected;
  pick.onclick = () => fileInput.click();
  $("cancelImport").onclick = () => dialog.close();
  dialog.onclose = () => {
    selected = null;
  };
  fileInput.onchange = async () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    const when = vietnam(file.lastModified || Date.now());
    name.value = file.name.replace(/\.[^.]+$/, "").slice(0, 180);
    date.value = when.day.replace(/(....)(..)(..)/, "$1-$2-$3");
    const size =
      (file.size / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 3 }) +
      " MB";
    $("fileInfo").textContent = size + " · Đang đọc thời lượng…";
    error.textContent = "";
    $("process").disabled = true;
    const item = (selected = { file, ext, time: when.time });
    dialog.showModal();
    try {
      if (
        !file.size ||
        !/^(m4a|mp3|wav|aac|ogg|opus|webm|amr|flac|mp4)$/.test(ext)
      )
        throw Error("Hãy chọn tệp âm thanh có định dạng được hỗ trợ.");
      if (file.size >= 49000000)
        throw Error("Chỉ nhận tệp dưới 49 MB và tối đa 300 phút.");
      item.durationMs = await duration(file);
      if (item !== selected) return;
      $("fileInfo").textContent =
        size + " · Khoảng " + stamp(item.durationMs) + " (phút:giây)";
      $("process").disabled = false;
    } catch (e) {
      if (item !== selected) return;
      $("fileInfo").textContent = size;
      error.textContent = e.message;
    }
  };
  $("uploadForm").onsubmit = async (event) => {
    event.preventDefault();
    if (!selected?.durationMs || pick.disabled) return;
    if (!mock && (!settings.backend || !settings.code)) {
      error.textContent = "Hãy nhập URL và mã truy cập trong Cài đặt.";
      return;
    }
    const { file, ext, time, durationMs } = selected;
    let title;
    try {
      title = cleanTitle(name.value.trim());
      if (/ - live$/i.test(title)) throw Error();
    } catch {
      error.textContent = "Cần tên hợp lệ, không kết thúc bằng “ - live”.";
      return;
    }
    const startedAt = date.value + "T" + time + "+07:00";
    const base = uniqueBase(
      title,
      startedAt,
      new Set([...rows].map((s) => s.base)),
    );
    const s = {
      base,
      title,
      startedAt,
      durationMs,
      ext,
      type: "upload",
      status: "uploading",
    };
    rows.add(s);
    pick.disabled = true;
    dialog.close();
    refresh();
    try {
      if (mock) {
        await new Promise((done) => setTimeout(done, 600));
        s.status = "pending";
        refresh();
        await new Promise((done) => setTimeout(done, 2400));
        s.status = "completed";
      } else {
        const fileId = await upload(s, file);
        s.status = "pending";
        refresh();
        Object.assign(
          s,
          await call("finalizeSession", { sessionId: s.sessionId, fileId }),
        );
        s.synced = true;
      }
    } catch (e) {
      s.error =
        e.message === "SET_FOLDER_ID"
          ? "Chưa cấu hình thư mục Soniox."
          : "Chưa xử lý được tệp. Kiểm tra kết nối và Cài đặt.";
      if (s.sessionId) {
        const info = await call("getSessionStatus", {
          sessionId: s.sessionId,
        }).catch(() => null);
        if (info?.audio) {
          Object.assign(s, info);
          s.synced = true;
        }
      }
    } finally {
      pick.disabled = false;
      refresh(true);
    }
  };
  return rows;
}
