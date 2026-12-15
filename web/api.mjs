export const settings = globalThis.AndroidAudio ? {} : globalThis.localStorage;
import { mock, audio, save, chunks } from "./store.mjs";
const processing = new Set();
export async function call(action, body = {}) {
  if (mock) {
    if (action === "getBalance")
      return {
        balanceUsd: 9.85,
        hoursLeft: 9.85 / 0.22,
        checkedAt: new Date().toISOString(),
      };
    if (action === "deleteSession") return { deleted: true };
    if (action === "saveTranscript") {
      const sessionId = crypto.randomUUID();
      processing.add(sessionId);
      setTimeout(() => processing.delete(sessionId), 3500);
      return { sessionId };
    }
    if (action === "getSessionStatus" && !processing.has(body.sessionId))
      return { status: "completed", audio: "demo" };
    if (action === "listSessions") return { sessions: [] };
    if (action === "getTempKey") return { ok: true };
    return { status: "pending", audio: "demo" };
  }
  const url = settings.backend,
    accessCode = settings.code;
  if (
    !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) ||
    !accessCode
  )
    throw Error("Kiểm tra URL /exec và mã truy cập trong Cài đặt.");
  const result = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ action, accessCode, ...body }),
    signal: AbortSignal.timeout(action === "getTempKey" ? 12000 : 120000),
  }).then((r) => r.json());
  if (
    !result.ok &&
    action === "getBalance" &&
    result.error ===
      "API key chưa có quyền xem số dư - vào console.soniox.com cấp thêm quyền"
  )
    throw Error(result.error);
  if (!result.ok)
    throw Error(/^[A-Z_]+$/.test(result.error) ? result.error : "Lỗi máy chủ");
  for (const session of result.sessions ?? [result]) {
    if (session.type === "upload" && session.durationMs === 1)
      session.durationMs = null;
  }
  return result;
}
const MiB = 1024 ** 2;
async function direct(url, blob, report) {
  for (let p = 0; p < blob.size;) {
    const end = Math.min(p + 8 * MiB, blob.size);
    const res = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.timeout = 90000;
      xhr.setRequestHeader(
        "Content-Range",
        "bytes " + p + "-" + (end - 1) + "/" + blob.size,
      );
      xhr.upload.onprogress = (e) =>
        report("upload", Math.floor((100 * (p + e.loaded)) / blob.size));
      xhr.onload = () => resolve(xhr);
      xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(Error("Drive"));
      xhr.send(blob.slice(p, end, blob.type));
    });
    if (res.status >= 200 && res.status < 300 && end === blob.size) {
      const { id } = JSON.parse(res.responseText);
      if (id) return id;
    }
    if (
      res.status !== 308 ||
      res.getResponseHeader("Range") !== "bytes=0-" + (end - 1)
    )
      throw Error("Drive");
    p = end;
  }
  throw Error("Chưa đủ audio");
}
function encode(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function upload(s, blob, report = () => {}) {
  report("upload", 0);
  blob ??= await audio(s);
  if (!blob.size) throw Error("Không có âm thanh trên máy");
  const { sessionId, ext } = s;
  const body = { sessionId, ext, size: blob.size };
  if (!sessionId && s.type === "upload") {
    const { title, startedAt, durationMs, type } = s;
    // Existing upload endpoint requires a positive value until Soniox returns audio_duration_ms.
    Object.assign(body, {
      title,
      startedAt,
      durationMs: durationMs ?? 1,
      type,
    });
  }
  const start = await call("startAudioUpload", {
    ...body,
    restart: s.restart === true,
  });
  const { uploadUrl, offset } = start;
  s.sessionId = body.sessionId = start.sessionId;
  s.restart = false;
  if (!offset)
    try {
      return await direct(uploadUrl, blob, report);
    } catch {
      // A lost PUT response may still leave a complete file in Drive.
      const list = await call("listSessions").catch(() => null);
      const existing = list?.sessions?.find(
        (r) => r.sessionId === s.sessionId,
      )?.audio;
      if (existing) return existing;
      report("upload", 0);
      await call("startAudioUpload", { ...body, restart: true });
    }
  for (let p = offset || 0; p < blob.size;) {
    const part = blob.slice(p, p + 5 * MiB);
    let r;
    try {
      r = await call("uploadAudioChunk", {
        sessionId: s.sessionId,
        offset: p,
        base64: await encode(part),
      });
    } catch (e) {
      s.restart = ["UPLOAD_FAILED", "RESTART_UPLOAD"].includes(e.message);
      throw e;
    }
    if (r.offset !== p + part.size) throw Error("Sai vị trí khúc âm thanh");
    p = r.offset;
    report("upload", Math.floor((100 * p) / blob.size));
  }
}
export async function simulate(report, compress = false) {
  for (const phase of compress ? ["compress", "upload"] : ["upload"]) {
    for (let p = 0; p <= 100; p += 5) {
      report(phase, p);
      await new Promise((r) => setTimeout(r, p === 45 ? 450 : 45));
    }
  }
  report("submit", 0);
  await new Promise((r) => setTimeout(r, 500));
}
export async function sync(s, report = () => {}) {
  s.error = "";
  try {
    if (!s.sessionId) {
      const { title, startedAt, durationMs } = s;
      Object.assign(
        s,
        await call("saveTranscript", {
          title,
          startedAt,
          durationMs,
          tokens: (await chunks("tokens", s.id)).flat(),
        }),
      );
      await save(s);
    } else
      Object.assign(
        s,
        await call("getSessionStatus", { sessionId: s.sessionId }),
      );
    if (!mock && !s.audio && !s.fileId) {
      s.fileId = await upload(s, undefined, report);
      await save(s);
    }
    if (mock) await simulate(report);
    report("submit", 0);
    Object.assign(
      s,
      await call("finalizeSession", {
        sessionId: s.sessionId,
        fileId: s.fileId || s.audio,
      }),
    );
    s.confirmed = Boolean(s.audio);
  } catch (e) {
    if (e.message === "INVALID_AUDIO") delete s.fileId;
    s.error = e.message;
  }
  await save(s);
}
