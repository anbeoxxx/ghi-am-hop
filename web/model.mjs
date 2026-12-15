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
