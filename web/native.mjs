// One request at a time so a permission prompt cannot race a snapshot.
export function bridge(port) {
  let tail = Promise.resolve();
  return (cmd, fields = {}) => {
    const result = tail.then(
      () =>
        new Promise((resolve, reject) => {
          port.onmessage = ({ data }) => {
            try {
              const value = JSON.parse(data);
              if (value.error) reject(Error("Android"));
              else resolve(value);
            } catch (e) {
              reject(e);
            }
          };
          port.postMessage(JSON.stringify({ ...fields, cmd }));
        }),
    );
    tail = result.catch(() => {});
    return result;
  };
}

export function nativeEngine({ id, onToken, onStatus, onState }, request) {
  let offset = 0,
    timer,
    closed = false,
    finish;
  const stopped = new Promise((resolve) => {
    finish = resolve;
  });
  async function poll() {
    if (closed) return;
    try {
      const s = await request("read", { id, offset });
      if (closed) return;
      if (s.id !== id) {
        closed = true;
        finish();
        return;
      }
      offset = Math.max(offset, s.offset);
      onToken(s.tokens);
      onStatus(s.status);
      if (!s.more) {
        onState(s);
        if (!s.active) {
          closed = true;
          finish();
          return;
        }
      }
      timer = setTimeout(poll, s.more ? 0 : 300);
    } catch {
      if (closed) return;
      onStatus("Chưa đọc được trạng thái máy");
      timer = setTimeout(poll, 1500);
    }
  }
  return {
    async start(data) {
      if (data) await request("start", { ...data, id });
      poll();
    },
    async cut(data) {
      const result = await request("cut", { ...data, id });
      this.detach();
      return result;
    },
    pause: () => request("pause", { id }),
    resume: () => request("resume", { id }),
    async stop() {
      let deadline;
      try {
        await Promise.race([
          request("stop", { id }).then(() => stopped),
          new Promise((resolve) => {
            deadline = setTimeout(() => {
              if (!closed) onStatus("Chưa xác nhận đã dừng. Kiểm tra thông báo ghi âm.");
              resolve();
            }, 35000);
          }),
        ]);
      } finally {
        clearTimeout(deadline);
      }
    },
    detach() {
      closed = true;
      clearTimeout(timer);
      finish();
    },
  };
}
