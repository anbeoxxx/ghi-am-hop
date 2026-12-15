export const settings = globalThis.AndroidAudio ? {} : globalThis.localStorage;
import { mock, audio, save, chunks } from "./store.mjs";
const processing = new Set();
export async function call(action, body = {}) {
  if (mock) {
    if (action === "getBalance")
      return { balanceUsd: 9.85, hoursLeft: 9.85 / 0.22, checkedAt: new Date().toISOString() };
    if (action === "deleteSession") return { deleted: true };
    if (action === "saveTranscript") {
      const sessionId = crypto.randomUUID();
      processing.add(sessionId);
      setTimeout(() => processing.delete(sessionId), 2000);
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
  if (!result.ok && action === "getBalance" && result.error ===
    "API key chưa có quyền xem số dư - vào console.soniox.com cấp thêm quyền")
    throw Error(result.error);
  if (!result.ok)
    throw Error(/^[A-Z_]+$/.test(result.error) ? result.error : "Lỗi máy chủ");
  for (const session of result.sessions ?? [result]) {
    if (session.type === "upload" && session.durationMs === 1) session.durationMs = null;
  }
  return result;
}
const MiB = 1024 ** 2;
async function direct(url, blob) {
  for (let p = 0; p < blob.size;) {
    const end = Math.min(p + 8 * MiB, blob.size);
    const res = await fetch(url, {
      method: "PUT",
      body: blob.slice(p, end, blob.type),
      headers: {
        "Content-Range": "bytes " + p + "-" + (end - 1) + "/" + blob.size,
      },
      signal: AbortSignal.timeout(90000),
    });
    if (res.ok && end === blob.size) {
      const { id } = await res.json();
      if (id) return id;
    }
    if (
      res.status !== 308 ||
      res.headers.get("Range") !== "bytes=0-" + (end - 1)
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
export async function upload(s, blob) {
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
      return await direct(uploadUrl, blob);
    } catch {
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
  }
}
export async function sync(s) {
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
      s.fileId = await upload(s);
      await save(s);
    }
    Object.assign(
      s,
      await call("finalizeSession", {
        sessionId: s.sessionId,
        fileId: s.fileId,
      }),
    );
    s.confirmed = Boolean(s.audio);
  } catch (e) {
    if (e.message === "INVALID_AUDIO") delete s.fileId;
    s.error = e.message;
  }
  await save(s);
}
