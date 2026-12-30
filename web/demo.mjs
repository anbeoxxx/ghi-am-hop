function part({ onStatus, onToken }) {
  const lines = [
    "Mình bắt đầu với kế hoạch tuần tới nhé.",
    "OK, team đã cập nhật timeline rồi.",
    "Phần thiết kế sẽ xong vào thứ Tư.",
    "Mình sẽ gửi bản review trước buổi họp.",
    "Còn phản hồi từ khách hàng thì sao?",
    "Feedback khá tốt, họ muốn thử trên tablet.",
    "Vậy mình chốt lịch demo vào thứ Sáu nhé.",
    "Được, mình sẽ gửi lời mời ngay hôm nay.",
  ];
  let t = 0,
    paused = false,
    timer,
    latest;
  function tick() {
    if (paused) return;
    if (t === 8) onStatus("Mất mạng · đang giữ 0,1 phút");
    if (t === 10) onStatus("Đang nối lại…");
    if (t === 11) {
      onStatus("Đang ghi");
      onToken([
        { text: "Nối lại", reconnect: true, is_final: true, start_ms: 8000 },
      ]);
    }
    if (t < 8 || t >= 11) {
      const n = t < 8 ? t : t - 3,
        i = Math.floor(n / 4),
        text = lines[i % lines.length];
      latest = {
        speaker: 1 + (i % 2),
        start_ms: (t - (n % 4)) * 1000,
        text:
          n % 4 === 3
            ? text
            : text.slice(0, Math.round((text.length * ((n % 4) + 1)) / 4)),
        is_final: n % 4 === 3,
      };
      onToken([latest]);
    }
    t++;
  }
  return {
    async start() {
      onStatus("Đang ghi");
      tick();
      timer = setInterval(tick, 1000);
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    stop() {
      clearInterval(timer);
      onToken(
        latest && !latest.is_final ? [{ ...latest, is_final: true }] : [],
      );
    },
  };
}

export function demo(options) {
  let current = part(options),
    paused = false;
  return {
    start: () => current.start(),
    pause() {
      paused = true;
      current.pause();
    },
    resume() {
      paused = false;
      current.resume();
    },
    stop: () => current.stop(),
    async cut(next, storage) {
      await storage;
      const old = current;
      current = part(next);
      if (paused) current.pause();
      await current.start();
      return { finished: Promise.resolve(old.stop()) };
    },
  };
}
