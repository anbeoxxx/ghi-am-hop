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
      offset = s.offset;
      onToken(s.tokens);
      onStatus(s.status);
      if (!s.more) {
        onState(s);
        if (!s.active) finish();
      }
      timer = setTimeout(poll, s.more ? 0 : s.active ? 300 : 4000);
    } catch {
      onStatus("Chưa đọc được trạng thái máy");
      timer = setTimeout(poll, 1500);
    }
  }
  return {
    async start(data) {
      if (data) await request("start", { ...data, id });
      poll();
    },
    pause: () => request("pause", { id }),
    resume: () => request("resume", { id }),
    async stop() {
      await request("stop", { id });
      await stopped;
    },
    detach() {
      closed = true;
      clearTimeout(timer);
      finish();
    },
  };
}
