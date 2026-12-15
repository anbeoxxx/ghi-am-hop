import { plan, limit, compress, fallback } from "./compress.mjs";
import { call, upload, settings } from "./api.mjs";
import { cleanTitle, uniqueBase, stamp, vietnam } from "./core.mjs";
import { mock } from "./store.mjs";

import { duration } from "./duration.mjs";

export function setupImport($, refresh, native) {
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
    if (!dialog.open) selected = null;
  };
  fileInput.onchange = async () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (!file) return;
    const info = native ? await native("importName").catch(() => null) : null;
    const filename = info?.name || file.name;
    const ext = filename.split(".").pop().toLowerCase();
    const when = vietnam(file.lastModified || Date.now());
    name.value = filename.replace(/\.[^.]+$/, "").slice(0, 180);
    date.value = when.day.replace(/(....)(..)(..)/, "$1-$2-$3");
    const size =
      (file.size / 1048576).toLocaleString("vi-VN", {
        maximumFractionDigits: 1,
      }) + " MB";
    $("fileInfo").textContent = size + " · Đang đọc thời lượng…";
    $("estimate").textContent = "";
    error.textContent = "";
    $("process").disabled = true;
    const item = (selected = { file, ext, time: when.time });
    dialog.showModal();
    try {
      if (
        !file.size ||
        !/^(m4a|mp3|wav|aac|ogg|opus|webm|amr|flac|mp4)$/.test(ext)
      )
        throw Error(
          "Chọn tệp M4A, MP4, AAC, MP3, WAV, OGG, Opus, WebM, AMR hoặc FLAC có dữ liệu.",
        );
      if (file.size >= limit && ext === "amr")
        throw Error("Tệp dài quá 300 phút.");
      item.durationMs = await duration(file);
      if (item !== selected) return;
      $("fileInfo").textContent =
        size +
        " · " +
        (item.durationMs
          ? "Khoảng " + stamp(item.durationMs) + " (phút:giây)"
          : "Không rõ thời lượng");
      item.plan = plan(file.size, item.durationMs ?? 18000000);
      if (item.plan) {
        if (!native && (!window.AudioDecoder || !window.AudioEncoder))
          throw Error(fallback);
        $("estimate").textContent =
          "Sẽ nén từ " + size + " xuống ~" + item.plan.mb + " MB trước khi tải";
      }
      $("process").disabled = false;
    } catch (e) {
      if (item !== selected) return;
      $("fileInfo").textContent = size;
      error.textContent = e.message;
    }
  };
  $("uploadForm").onsubmit = async (event) => {
    event.preventDefault();
    if ($("process").disabled || !selected || pick.disabled) return;
    if (!mock && (!settings.backend || !settings.code)) {
      error.textContent = "Hãy nhập URL và mã truy cập trong Cài đặt.";
      return;
    }
    let { file, ext, time, durationMs, plan: compression } = selected;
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
      if (compression) {
        const progress = (percent) => {
          $("compression").hidden = percent >= 100;
          $("compressText").textContent = "Đang nén tệp… " + percent + "%";
          $("compressBar").value = percent;
        };
        progress(0);
        if (native) {
          s.ext = "m4a";
          const { job } = await native("importAudio", {
            title,
            startedAt,
            durationMs,
            backend: settings.backend,
            code: settings.code,
          });
          for (;;) {
            await new Promise((done) => setTimeout(done, 1000));
            const status = await native("importStatus", { job });
            progress(status.percent);
            if (status.failure) {
              s.error = status.failure;
              return;
            }
            if (status.complete) {
              Object.assign(s, {
                sessionId: status.sessionId,
                synced: true,
                status: "pending",
              });
              return;
            }
          }
        }
        try {
          file = await compress(file, compression.bitrate, progress);
        } catch {
          s.error = fallback;
          return;
        }
        if (file.size >= limit) {
          s.error = "Tệp sau nén vẫn từ 49 MB. Hãy chia nhỏ tệp.";
          return;
        }
        s.ext = "ogg";
        if (mock && durationMs && durationMs <= 300000) {
          const decoded = await new OfflineAudioContext(
            1,
            1,
            16000,
          ).decodeAudioData(await file.arrayBuffer());
          if (Math.abs(decoded.duration * 1000 - durationMs) > 1000)
            throw Error("duration");
        }
      }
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
      $("compression").hidden = true;
      pick.disabled = false;
      refresh(true);
    }
  };
  return rows;
}
