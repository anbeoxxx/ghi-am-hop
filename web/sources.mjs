import { getMic, meter } from "./input.mjs";

const $ = (id) => document.getElementById(id);
const micIcon =
  '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>';
const pcIcon =
  '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
const bars = '<span class="vu"><u></u><u></u><u></u><u></u><u></u></span>';
const speakerIcon =
  '<path d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>';
const headphonesIcon =
  '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/>';

export function sources(recorder, onSwitch) {
  const channel = window.gahAudioVersion === 1 && window.chrome?.webview;
  if (!channel) return;
  const canSwitch = window.gahCanSwitch === true;
  const send = (s) => channel.postMessage("gah:" + s);
  $("record").insertAdjacentHTML(
    "afterbegin",
    '<div id="hint" role="status" hidden></div>',
  );
  document.querySelector(".meter").insertAdjacentHTML(
    "afterend",
    `<div class="src">
 <button id="mic" role="switch" aria-label="Mic máy này"><svg viewBox="0 0 24 24">${micIcon}<path class="cut" d="M4 3l16 18"/></svg><span></span></button>
 <button id="audioSource" aria-haspopup="dialog"></button></div>`,
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    '<dialog id="picker" aria-label="Chọn nguồn tiếng"></dialog>',
  );
  const mic = $("mic"),
    source = $("audioSource"),
    picker = $("picker"),
    hint = $("hint");
  const room = { id: "mic", n: "Dùng mic", d: "Ghi tiếng trong phòng" };
  const all = {
    id: "all",
    n: "Toàn bộ tiếng máy",
    d: "Gộp mọi loa và tai nghe",
  };
  let rollback, endpoint = "", endpointId, switchError = "",
    devices = [],
    apps = [],
    switching = false,
    busy = false,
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
  const choices = () => [room, ...devices, ...apps, all];
  const headphones = (s) => /head(phone|set)|tai nghe|earbuds|airpods/i.test(s.n);
  function icon(s) {
    const node = document.createElement(s.icon ? "img" : "span");
    node.className = "ic";
    if (s.icon) {
      node.alt = "";
      node.src = "data:image/png;base64," + s.icon;
    } else {
      let path = pcIcon;
      if (s === room) {
        node.classList.add("mic");
        path = micIcon;
      } else if (s.device) {
        node.classList.add("device");
        path = headphones(s) ? headphonesIcon : speakerIcon;
      }
      node.innerHTML = '<svg viewBox="0 0 24 24">' + path + "</svg>";
    }
    return node;
  }
  function description(s) {
    if (s.device) {
      const names = s.apps?.join(", ");
      const state = names ? names + " phát ra đây" : s.level > 0.0001 ? "Đang phát tiếng" : "";
      return [s.isDefault && "Đang dùng", s.muted && "Đang tắt tiếng", state].filter(Boolean).join(", ") || "Chưa phát tiếng";
    }
    if (s.d) return s.d;
    if (s.muted) return "Đang bị tắt tiếng riêng";
    if (s.level > 0.0001) return "Đang phát tiếng";
    return s.id === "chrome.exe" ? "Gồm mọi tab đang mở" : "Chưa phát tiếng";
  }
  function draw() {
    source.innerHTML =
      "<b></b><small>" + bars + '</small><i class="car"></i>';
    source.prepend(icon(cur));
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
    const from = cur === all ? "mọi tiếng máy phát ra" : (cur.device ? "mọi tiếng ra " : "tiếng từ ") + cur.n;
    $("empty").textContent =
      cur === room
        ? "Bấm Ghi để ghi tiếng trong phòng qua mic."
        : "Bấm Ghi để ghi " +
          from +
          (input.mic ? " và mic máy này" : "") +
          (cur.device ? "." : ". Loa tắt vẫn ghi được.");
    refresh();
  }
  function refresh() {
    const now = performance.now();
    const list = choices();
    const current = list.find((x) => x.id === cur.id);
    const level = recording
      ? now - received < 400
        ? peak
        : 0
      : picker.open
        ? current?.level
        : 0;
    function wave(v, value) {
      const on = value > 0.0001;
      v.classList.toggle("on", on);
      for (const [i, u] of [...v.children].entries())
        u.style.height =
          (on
            ? 4 + Math.min(14, Math.sqrt(value) * [18, 36, 52, 28, 15][i])
            : 3) + "px";
    }
    wave(source.querySelector(".vu"), paused ? 0 : level);
    if (picker.open)
      for (const b of picker.querySelectorAll("button")) {
        const s = list.find((x) => x.id === b.dataset.s);
        if (!s) continue;
        b.querySelector("small").textContent = description(s);
        wave(b.querySelector(".vu"), s === room && recording && cur === room && !paused ? level : s.level);
      }
    let h = "";
    if (cur === room && micFailed) h = "Không mở được mic. Kiểm tra quyền mic hoặc chọn nguồn khác.";
    if (cur !== room) {
      const output = (cur.device && current) || (endpoint && devices.find((s) =>
        endpointId ? s.id === "device:" + endpointId : s.n === endpoint));
      if (output?.muted)
        h = output.n + " đang bị tắt tiếng trong Windows nên GAH có thể không nghe được. Bật tiếng lại, hoặc họp bằng Chrome rồi chọn Google Chrome.";
      else if (cur.device && !current && recording) {
        h = (headphones(cur) ? "Tai nghe đã rút." : cur.n + " đã ngắt kết nối.") +
          (endpoint ? " GAH chuyển theo tiếng họp sang " + endpoint + "." : " Chọn loa có vạch sóng đang nhảy.");
      } else if (failed)
        h = "Không thu được tiếng từ " + cur.n + ". Kiểm tra nguồn tiếng Windows.";
      else if (!current && recording)
        h = cur.n + " đã đóng. GAH vẫn ghi và tự bắt tiếng lại khi app mở lên.";
      else if (current?.muted)
        h = "Windows đang tắt tiếng riêng " + cur.n + " nên GAH không nghe được. Bật lại trong Volume Mixer, loa máy vẫn tắt được.";
      else if (recording && !paused && now - last >= (cur.device ? 5000 : 20000))
        h = cur.device
          ? "Chưa nghe thấy tiếng ra " + cur.n + ". Chọn loa có vạch sóng đang nhảy."
          : "Chưa nghe thấy tiếng từ " + cur.n + ". Kiểm tra cuộc họp đã vào chưa.";
      else if (micFailed)
        h = "Không mở được mic. GAH vẫn ghi tiếng từ " + cur.n + ".";
    }
    if (recording && endpoint && !cur.device && cur !== room) h = "Đang bắt mọi tiếng ra " + endpoint + ". " + h;
    if (switchError) h = switchError + " " + h;
    const warn = cur !== room && input.mic && !ack;
    if (warn)
      h += (h ? " " : "") + "Mic máy này đang bật, GAH sẽ ghi cả tiếng nói quanh máy. Đeo tai nghe thì dùng được. Nghe bằng loa ngoài thì câu chữ sẽ bị lặp.";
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
    if (mic.disabled || (cur === room && input.mic)) return;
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
      const heading = s === devices[0] ? "Tiếng ra loa, tai nghe"
        : s === apps[0] ? "Tiếng từ phần mềm" : s === all ? "Khác" : "";
      if (heading) picker.insertAdjacentHTML("beforeend", "<h3>" + heading + "</h3>");
      const b = document.createElement("button");
      b.dataset.s = s.id;
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", cur.id === s.id);
      b.innerHTML =
        "<span><b></b><small></small></span>" +
        bars +
        '<span class="ck">' +
        (cur.id === s.id ? "✓" : "") +
        "</span>";
      b.prepend(icon(s));
      b.querySelector("b").textContent = s.n;
      picker.append(b);
    }
    refresh();
    const r = source.getBoundingClientRect();
    picker.style.maxHeight = Math.max(140, r.top - 16) + "px";
    picker.style.left =
      Math.max(12, Math.min(r.left, innerWidth - picker.offsetWidth - 12)) +
      "px";
    picker.style.top = Math.max(8, r.top - picker.offsetHeight - 8) + "px";
  }

  // The host meters render endpoints only. Release the preview as soon as the menu closes.
  let stopPreview;
  async function preview() {
    if (recording && cur === room && !paused && input.mic) return;
    let stream;
    try {
      stream = await getMic();
      if (!picker.open || stopPreview) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new AudioContext();
      const stop = meter(ctx, ctx.createMediaStreamSource(stream), (v) => room.level = v);
      stopPreview = () => {
        stop();
        stream.getTracks().forEach((t) => t.stop());
        ctx.close();
      };
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      room.level = 0;
    }
  }
  source.onclick = () => {
    picker.showModal();
    menu();
    send("watch");
    preview();
  };
  picker.onclose = () => {
    send("hide");
    stopPreview?.();
    stopPreview = null;
    refresh();
  };
  function lock() {
    source.disabled = busy || switching || (recording && !canSwitch);
    mic.disabled = busy || switching;
  }
  picker.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b && e.target !== picker) return;
    picker.close();
    const next = choices().find((x) => x.id === b?.dataset.s);
    if (!next || source.disabled || next.id === cur.id) return;
    const engine = recorder();
    const oldEndpoint = endpoint, oldId = endpointId;
    switchError = "";
    ack = failed = micFailed = false;
    endpoint = "";
    last = performance.now();
    peak = 0;
    if (recording) {
      switching = true;
      lock();
      try {
        if (!(await engine.setSource(next.id))) throw Error("Source unavailable");
        if (engine !== recorder()) return;
        rollback = next === room ? null : cur;
        onSwitch(next.n);
      } catch {
        if (engine !== recorder()) return;
        endpoint = oldEndpoint;
        endpointId = oldId;
        switchError = "Không chuyển được sang " + next.n + ". Vẫn ghi từ " + cur.n + ".";
        micFailed = false;
        draw();
        return;
      } finally {
        switching = false;
        lock();
      }
    } else {
      input.id = next.id;
      if (cur === room || next === room) input.mic = next === room;
    }
    cur = next;
    draw();
  };
  async function restoreSource() {
    const previous = rollback, engine = recorder();
    rollback = null;
    switching = true;
    lock();
    try {
      if (!(await engine.setSource(previous.id)) || engine !== recorder()) return;
      switchError = "Không thu được tiếng từ " + cur.n + ". Đã quay lại " + previous.n + ".";
      cur = previous;
      endpoint = "";
      failed = false;
      onSwitch(cur.n);
      draw();
    } catch {
      failed = true;
    } finally {
      switching = false;
      lock();
    }
  }
  channel.addEventListener("message", ({ data }) => {
    if (data?.source && data.source !== cur.id) return;
    if (typeof data?.pcm === "string") rollback = null;
    if (typeof data?.endpoint === "string") {
      endpoint = data.endpoint;
      endpointId = data.endpointId;
    }
    if (data?.audioError) {
      failed = true;
      if (recording && rollback && !switching && !busy) void restoreSource();
    }
    if (!data?.apps) return;
    const before = choices();
    apps = data.apps;
    devices = canSwitch && Array.isArray(data.devices)
      ? data.devices.map((s) => ({ ...s, id: "device:" + s.id, device: true }))
      : [];
    all.level = Math.max(0, ...(devices.length ? devices : apps).map((x) => x.level));
    const after = choices();
    if (picker.open && (before.length !== after.length ||
        after.some((s, i) => s.id !== before[i].id || s.n !== before[i].n))) menu();
  });
  setInterval(() => {
    if (recording || picker.open) refresh();
  }, 200);
  draw();
  return {
    input,
    update(active, pause, pending) {
      busy = pending;
      if (active !== recording && picker.open) picker.close();
      if (active !== recording || paused !== pause) {
        last = performance.now();
        peak = 0;
        failed = false;
      }
      if (!active) {
        rollback = null;
        switchError = endpoint = "";
      }
      recording = active;
      paused = pause;
      lock();
      refresh();
    },
  };
}
