export function state(s) {
  if (s.type === "upload") {
    if (s.standard || s.status === "completed") return "Xong";
    if (s.error || s.status === "failed") return "Lỗi";
    return s.status === "uploading" ? "Đang tải" : "Đang xử lý";
  }
  if (s.recording) return "Đang ghi dở";
  if (s.standard || s.status === "completed") return "Bản chuẩn sẵn sàng";
  if (s.error || s.status === "failed") return "Lỗi";
  if (["pending", "cleanup", "submitting"].includes(s.status))
    return "Đang xử lý bản chuẩn";
  return "Chờ tải lên";
}
export function shift(tokens, offset) {
  return tokens
    .filter((t) => !["<fin>", "<end>"].includes(t.text))
    .map((t) => ({
      ...t,
      start_ms: offset + (t.start_ms ?? 0),
      end_ms: offset + (t.end_ms ?? t.start_ms ?? 0),
    }));
}
// Keep unacknowledged frames in order. Disk keys are absolute sample times.
export class Queue {
  constructor(disk, limit = 300) {
    this.disk = disk;
    this.limit = limit;
    this.frames = [];
    this.end = 0;
    this.next = 0;
  }
  push(data) {
    const start = this.end;
    this.end += data.byteLength / 32;
    const frame = { start, end: this.end, data };
    this.frames.push(frame);
    if (this.frames.length > this.limit) {
      frame.data = null;
      return this.disk("put", start, data);
    }
  }
  ack(ms) {
    let count = 0;
    while (count < this.frames.length && this.frames[count].end <= ms) count++;
    for (const f of this.frames.splice(0, count))
      if (!f.data) this.disk("delete", f.start);
    this.next = Math.max(0, this.next - count);
  }
  rewind() {
    this.next = 0;
    return this.frames[0]?.start ?? this.end;
  }
  async send(socket, valid) {
    const frame = this.frames[this.next];
    if (!frame) return false;
    const data = frame.data ?? (await this.disk("get", frame.start));
    if (!valid() || this.frames[this.next] !== frame) return false;
    socket.send(data);
    this.next++;
    return true;
  }
  get waiting() {
    return this.end - (this.frames[this.next]?.start ?? this.end);
  }
}

export function retryLabel(reason) {
  switch (reason) {
    case "OFFLINE": return "Chờ mạng để thử lại";
    case "INTERRUPTED": return "Mạng chậm hoặc bị ngắt, sẽ thử lại";
    case "BUSY":
    case "RATE_LIMIT": return "Máy chủ bận, sẽ thử lại";
    case "DENIED": return "Sai mã truy cập. Nhập lại mã rồi gửi lại";
    case "DRIVE":
    case "INVALID_AUDIO":
    case "UPLOAD_FAILED": return "Drive từ chối tệp. Kiểm tra quyền và dung lượng";
    case "MISSING": return "Tệp âm thanh thiếu hoặc rỗng. Khôi phục tệp rồi gửi lại";
    default: return reason ? "Chưa gửi được (" + reason + ")" : "Chưa gửi được, máy sẽ tự thử lại";
  }
}

export function stage(s, since, now = Date.now()) {
  if (s.standard || s.status === "completed") return ["Xong"];
  if (s.phase === "submit") return ["Đang gửi Soniox", null];
  if (s.error || s.status === "failed")
    return [
      "Lỗi",
      undefined,
      (s.error && "Không xử lý được. Kiểm tra kết nối và thử lại.") ||
        (s.audio ? "Soniox xử lý không thành công." : "Tải lên bị gián đoạn."),
    ];
  if (s.phase === "compress") return ["Đang nén " + s.percent + "%", s.percent];
  if (s.phase === "waiting") return [retryLabel(s.reason), null];
  if (s.phase === "upload")
    return ["Đang tải lên " + s.percent + "%", s.percent];
  if (s.status === "submitting") return ["Đang gửi Soniox", null];
  if (["pending", "cleanup"].includes(s.status) || s.phase === "processing") {
    const total = Math.max(60000, (s.durationMs || 0) / 10),
      elapsed = Math.max(0, now - since);
    return [
      "Soniox đang xử lý",
      Math.min(95, Math.floor((elapsed * 100) / total)),
      "Ước tính còn ~" +
        Math.max(1, Math.ceil((total - elapsed) / 60000)) +
        " phút",
    ];
  }
  if (s.audio || s.fileId) return ["Đã tải lên Drive"];
  if (s.status === "uploading")
    return ["Chưa tải xong", undefined, "Không có tiến độ từ thiết bị gửi."];
  return [state(s)];
}
export function needsFinalize(s) {
  return !!(
    s.sessionId &&
    (s.audio || s.fileId) &&
    !s.standard &&
    ["uploaded", "uploading", "live"].includes(s.status)
  );
}
