const $ = (id) => document.getElementById(id);
const micIcon =
  '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>';
const pcIcon =
  '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
const bars = '<span class="vu"><u></u><u></u><u></u><u></u><u></u></span>';
export function sources(mock, recorder) {
  const params = new URLSearchParams(location.search);
  const demo = mock && params.get("nguon") === "1";
  const channel = window.gahAudioVersion === 1 && window.chrome?.webview;
  if (!demo && !channel) return;
  const send = (s) => {
    if (!mock) channel.postMessage("gah:" + s);
  };
  $("record").insertAdjacentHTML(
    "afterbegin",
    '<div id="hint" role="status" hidden></div>',
  );
  document.querySelector(".meter").insertAdjacentHTML(
    "afterend",
    `<div class="src">
 <button id="mic" role="switch" aria-label="Mic máy này"><svg viewBox="0 0 24 24">${micIcon}<path class="cut" d="M4 3l16 18"/></svg><span></span></button>
 <button id="source" aria-haspopup="dialog"></button></div>`,
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    '<dialog id="picker" aria-label="Chọn nguồn tiếng"></dialog>',
  );
  const mic = $("mic"),
    source = $("source"),
    picker = $("picker"),
    hint = $("hint");
  const room = { id: "mic", n: "Dùng mic", d: "Ghi tiếng trong phòng" };
  const all = {
    id: "all",
    n: "Toàn bộ tiếng máy",
    d: "Gồm cả thông báo và nhạc",
  };
  let endpoint = "",
    apps = [],
    cur = room,
    ack = false,
    recording = false,
    paused = false,
    last = 0,
    peak = 0,
    received = 0,
    failed = false,
    micFailed = false;
  const input = {
    id: "mic",
    mic: true,
    level(value) {
      peak = value;
      failed = false;
      received = performance.now();
      if (value > 0.0001) last = received;
    },
    micError() {
      input.mic = false;
      micFailed = true;
      draw();
    },
  };
  const choices = () => [room, ...apps, all];
  function icon(s) {
    if (demo && s !== room && s !== all)
      return (
        '<span class="ic" style="background:' +
        {
          "ms-teams.exe": "#5059c9",
          "chrome.exe": "#3b6fd4",
          "webex.exe": "#0b7fa8",
        }[s.id] +
        '">' +
        (s.id === "ms-teams.exe" ? "T" : s.id[0].toUpperCase()) +
        "</span>"
      );
    if (s.icon)
      return (
        '<img class="ic" alt="" src="data:image/png;base64,' + s.icon + '">'
      );
    return (
      '<span class="ic"><svg viewBox="0 0 24 24">' +
      (s === room ? micIcon : pcIcon) +
      "</svg></span>"
    );
  }
  function draw() {
    source.innerHTML =
      icon(cur) + "<b></b><small>" + bars + '</small><i class="car"></i>';
    source.querySelector("b").textContent = cur.n;
    source.ariaLabel = "Nguồn tiếng: " + cur.n;
    mic.setAttribute("aria-checked", input.mic);
    mic.querySelector("span").textContent = input.mic ? "Mic bật" : "Mic tắt";
    mic.title =
      cur === room
        ? "Đang dùng mic làm nguồn ghi"
        : input.mic
          ? "Tắt mic"
          : "Bật mic";
    const from = cur === all ? "mọi tiếng máy phát ra" : "tiếng từ " + cur.n;
    $("empty").textContent =
      cur === room
        ? "Bấm Ghi để ghi tiếng trong phòng qua mic."
        : "Bấm Ghi để ghi " +
          from +
          (input.mic ? " và mic máy này" : "") +
          ". Loa tắt vẫn ghi được.";
    refresh();
  }
  function refresh() {
    const now = performance.now();
    const current = choices().find((x) => x.id === cur.id);
    const level = recording
      ? now - received < 400
        ? peak
        : 0
      : picker.open
        ? current?.level
        : 0;
    function wave(v, value) {
      const on = value > 0.0001 && !paused;
      v.classList.toggle("on", on);
      for (const [i, u] of [...v.children].entries())
        u.style.height =
          (on
            ? 4 + Math.min(14, Math.sqrt(value) * [18, 36, 52, 28, 15][i])
            : 3) + "px";
    }
    wave(source.querySelector(".vu"), level);
    if (picker.open)
      for (const b of picker.querySelectorAll("button")) {
        const s = choices().find((x) => x.id === b.dataset.s);
        if (!s) continue;
        b.querySelector("small").textContent =
          s.d ||
          (s.muted
            ? "Đang bị tắt tiếng riêng"
            : s.level > 0.0001
              ? "Đang phát tiếng"
              : s.id === "chrome.exe"
                ? "Gồm mọi tab đang mở"
                : "Chưa phát tiếng");
        wave(b.querySelector(".vu"), s.level);
      }
    let h = "";
    if (cur !== room) {
      if (failed)
        h =
          "Không thu được tiếng từ " +
          cur.n +
          ". Kiểm tra nguồn tiếng Windows.";
      else if (!current && recording)
        h = cur.n + " đã đóng. GAH vẫn ghi và tự bắt tiếng lại khi app mở lên.";
      else if (current?.muted)
        h =
          "Windows đang tắt tiếng riêng " +
          cur.n +
          " nên GAH không nghe được. Bật lại trong Volume Mixer, loa máy vẫn tắt được.";
      else if (recording && !paused && now - last >= 20000)
        h =
          "Chưa nghe thấy tiếng từ " +
          cur.n +
          ". Kiểm tra cuộc họp đã vào chưa.";
      else if (micFailed)
        h = "Không mở được mic. GAH vẫn ghi tiếng từ " + cur.n + ".";
    }
    if (recording && endpoint) h = `Đang bắt mọi tiếng ra ${endpoint}.` + (h ? " " + h : "");
    const warn = cur !== room && input.mic && !ack;
    if (warn)
      h +=
        (h ? " " : "") +
        "Mic máy này đang bật, GAH sẽ ghi cả tiếng nói quanh máy. Nếu S11 hoặc loa ngoài đang phát tiếng họp, câu chữ sẽ bị lặp. Nên nghe bằng tai nghe.";
    if (hint.dataset.key !== h) {
      hint.dataset.key = h;
      hint.hidden = !h;
      hint.innerHTML =
        "<span></span>" +
        (warn
          ? '<button data-h="ack">Đã hiểu</button><button data-h="off">Tắt mic</button>'
          : "");
      hint.firstChild.textContent = h;
    }
  }
  function toggle() {
    if (cur === room) return;
    input.mic = !input.mic;
    ack = micFailed = false;
    recorder()?.setMic?.(input.mic);
    draw();
  }
  mic.onclick = toggle;
  hint.onclick = (e) => {
    if (e.target.dataset.h === "ack") {
      ack = true;
      refresh();
    }
    if (e.target.dataset.h === "off") toggle();
  };
  function menu() {
    picker.replaceChildren();
    for (const s of choices()) {
      if (s === all) picker.insertAdjacentHTML("beforeend", "<h3>Khác</h3>");
      const b = document.createElement("button");
      b.dataset.s = s.id;
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", cur.id === s.id);
      b.innerHTML =
        icon(s) +
        "<span><b></b><small></small></span>" +
        bars +
        '<span class="ck">' +
        (cur.id === s.id ? "✓" : "") +
        "</span>";
      b.querySelector("b").textContent = s.n;
      picker.append(b);
      if (s === room)
        picker.insertAdjacentHTML("beforeend", "<h3>Tiếng từ app đang mở</h3>");
    }
    const r = source.getBoundingClientRect();
    picker.style.left =
      Math.max(12, Math.min(r.left, innerWidth - picker.offsetWidth - 12)) +
      "px";
    picker.style.top = Math.max(8, r.top - picker.offsetHeight - 8) + "px";
    refresh();
  }
  source.onclick = () => {
    picker.showModal();
    menu();
    send("watch");
  };
  picker.onclose = () => {
    send("hide");
    refresh();
  };
  picker.onclick = (e) => {
    const b = e.target.closest("button");
    if (b && b.dataset.s !== cur.id) {
      cur = choices().find((x) => x.id === b.dataset.s);
      input.id = cur.id;
      input.mic = cur === room;
      ack = failed = micFailed = false;
      draw();
    }
    if (b || e.target === picker) picker.close();
  };
  if (!mock)
    channel.addEventListener("message", ({ data }) => {
      if (typeof data?.endpoint === "string") endpoint = data.endpoint;
      if (data?.audioError) failed = true;
      if (!data?.apps) return;
      const changed =
        apps.map((a) => a.id).join() !== data.apps.map((a) => a.id).join();
      apps = data.apps;
      all.level = Math.max(0, ...apps.map((x) => x.level));
      if (changed && picker.open) menu();
    });
  if (demo)
    apps = [
      { id: "ms-teams.exe", n: "Microsoft Teams" },
      { id: "webex.exe", n: "Webex" },
      { id: "chrome.exe", n: "Google Chrome" },
    ];
  setInterval(() => {
    if (!recording && !picker.open) return;
    if (demo) {
      const mode = params.get("sit");
      if (mode === "gone" && recording)
        apps = apps.filter((a) => a.id !== cur.id);
      for (const a of apps) {
        a.muted = mode === "mute";
        a.level = mode ? 0 : Math.random() * 0.3;
      }
      input.level(mode ? 0 : Math.random() * 0.3);
    }
    refresh();
  }, 200);
  draw();
  return {
    input,
    update(active, pause, busy) {
      if (active !== recording || paused !== pause) {
        last = performance.now();
        peak = 0;
        failed = false;
      }
      if (!active) endpoint = "";
      recording = active;
      paused = pause;
      source.disabled = active || busy;
      mic.disabled = busy;
      refresh();
    },
  };
}
