import { sources } from "./sources.mjs";
import { setupImport } from "./import.mjs";
import { bridge, nativeEngine } from "./native.mjs";
import {
  mock,
  deleteLocal,
  io,
  chunks,
  save,
  removeAudio,
  audio,
  range,
} from "./store.mjs";
import { uniqueBase, cleanTitle, transcript, stamp } from "./core.mjs";
import { state, stage, retryLabel, needsFinalize } from "./model.mjs";
import { engine } from "./engine.mjs";
import { demo } from "./demo.mjs";
import { call, sync, settings } from "./api.mjs";
const native =
  !mock && window.AndroidAudio ? bridge(window.AndroidAudio) : null;
const $ = (id) => document.getElementById(id);
const title = $("title"),
  feed = $("feed"),
  warning = $("warning");
$("demo").hidden = !mock;
const audioSources = sources(
  () => rec,
  (name) => {
    if (take) take.last = null;
    el("div", $("clock").textContent + " · Chuyển sang " + name, feed, "sw");
    if (follow) feed.scrollTop = feed.scrollHeight;
  },
);
const haiku = $("haiku");
if (haiku) haiku.checked = false;
const tiny = matchMedia("(width < 360px), (height < 260px)");
$("cable").hidden = !window.gahAudioVersion;
const theme = $("theme"),
  systemDark = matchMedia("(prefers-color-scheme: dark)");
theme.value = localStorage.getItem("theme") || "auto";
function applyTheme() {
  const dark =
    theme.value === "dark" || (theme.value === "auto" && systemDark.matches);
  document.documentElement.classList.toggle("night", dark);
  document.querySelector('meta[name="theme-color"]').content = dark
    ? "#151917"
    : "#ffffff";
}
theme.onchange = () => {
  localStorage.setItem("theme", theme.value);
  applyTheme();
};
$("toggleTheme").onclick = () => {
  theme.value = document.documentElement.classList.contains("night")
    ? "light"
    : "dark";
  theme.onchange();
};
systemDark.onchange = applyTheme;
applyTheme();
function defaultTitle() {
  return (
    "Cuộc họp " +
    new Date().toLocaleTimeString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
  );
}
title.placeholder = defaultTitle();
if (mock) title.value = "Kế hoạch tuần tới";
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");
function el(tag, text, parent, cls = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  parent.append(node);
  return node;
}
let session,
  rec,
  paused = false,
  busy = false,
  tick,
  lock,
  status = "",
  follow = true;

const pending = new Set(),
  closing = new Map();
let take;
async function claim(t) {
  const id = t.session.id;
  if (!navigator.locks) return true;
  return new Promise((resolve) =>
    navigator.locks.request("record-" + id, { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      if (lock)
        return new Promise((release) => {
          t.release = release;
        });
    }),
  );
}
const bar = document.querySelector(".console");
function placeBar() {
  const away = $("record").hidden;
  const parent = away && rec ? document.querySelector("main") : $("record");
  if (bar.parentElement !== parent) parent.append(bar);
  bar.classList.toggle("recording", !!rec);
  bar.classList.toggle("paused", paused);
}
if (audioSources)
  $("guide").onclick = () => {
    page("settings");
    $("cable").open = true;
    $("cable").scrollIntoView();
  };
let selected, returnPage;
function page(id) {
  audioSources?.leave();
  if (id !== "reader") {
    selected = null;
    $("recent").querySelector(".active")?.classList.remove("active");
  }
  if (tiny.matches) id = "record";
  for (const section of document.querySelectorAll("section"))
    section.hidden = section.id !== id;
  for (const b of document.querySelectorAll("nav [data-page]"))
    b.classList.toggle("active", b.dataset.page === id);
  placeBar();
  if (id === "library") refresh(true);
  if (id === "settings" || id === "record") refreshBalance();
  if (id === "record" && follow) feed.scrollTop = feed.scrollHeight;
}
for (const b of document.querySelectorAll("nav [data-page]"))
  b.onclick = () => page(b.dataset.page);
if (native) Object.assign(settings, await native("settings").catch(() => ({})));
let balanceVersion = 0,
  nextBalanceCheck = 0;
const balance = $("balance"),
  low = $("lowBalance"),
  reload = $("reloadBalance");
async function refreshBalance(force = false) {
  if (reload.disabled || (!force && Date.now() < nextBalanceCheck)) return;
  if (!mock && (!settings.backend || !settings.code)) {
    balance.textContent = "Số dư Soniox: cần URL và mã truy cập";
    return;
  }
  const version = balanceVersion;
  reload.disabled = true;
  $("checkedAt").textContent = "Đang kiểm tra…";
  try {
    const { balanceUsd, hoursLeft, checkedAt } = await call("getBalance");
    if (version !== balanceVersion) return;
    const amount = balanceUsd.toLocaleString("vi-VN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    balance.textContent =
      "Số dư Soniox: " +
      amount +
      " USD (~" +
      Math.max(0, Math.floor(hoursLeft)) +
      " giờ ghi)";
    low.textContent = balance.textContent;
    low.hidden = balanceUsd >= 2;
    balance.dataset.level = low.dataset.level =
      balanceUsd < 0.5 ? "critical" : balanceUsd < 2 ? "low" : "";
    $("checkedAt").textContent =
      "Cập nhật lúc " +
      new Date(checkedAt).toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      });
    nextBalanceCheck = Date.parse(checkedAt) + 300000;
  } catch (error) {
    if (version !== balanceVersion) return;
    $("checkedAt").textContent = error.message.startsWith("API key chưa")
      ? error.message
      : "Không tải được số dư. Kiểm tra kết nối và cài đặt.";
  } finally {
    if (version === balanceVersion) reload.disabled = false;
  }
}
reload.onclick = () => refreshBalance(true);
refreshBalance();
setInterval(() => {
  if (!document.hidden) refreshBalance();
}, 300000);
for (const key of ["backend", "code"]) {
  const input = $(key);
  input.value = mock ? "" : settings[key] || "";
  input.disabled = mock;
  input.oninput = () => {
    settings[key] = input.value.trim();
    balanceVersion++;
    nextBalanceCheck = 0;
    reload.disabled = false;
    balance.textContent = "Số dư Soniox";
    balance.dataset.level = $("checkedAt").textContent = "";
    low.hidden = true;
    $("result").textContent = "";
  };
}
$("check").onclick = async () => {
  $("check").disabled = true;
  try {
    const r = await call("getTempKey");
    $("result").textContent = mock
      ? "Đạt (giả lập)"
      : r.apiKey
        ? "Đạt"
        : "Không đạt";
  } catch {
    $("result").textContent = "Không đạt. Kiểm tra URL, mã và mạng.";
  } finally {
    $("check").disabled = false;
  }
};
function warn(key, text, priority = 1) {
  warning.querySelector("[data-key=" + key + "]")?.remove();
  if (!text) return;
  const item = el("div", text, warning);
  item.dataset.key = key;
  item.dataset.priority = priority;
  const before = [...warning.children].find(
    (node) => Number(node.dataset.priority) < priority,
  );
  if (before) warning.insertBefore(item, before);
}
async function wake() {
  if (native || lock || document.hidden || (!rec && $("black").hidden)) return;
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    warn("wake");
    lock = sentinel;
    sentinel.onrelease = () => (lock = null);
  } catch {
    warn("wake", "Không giữ được màn hình sáng. Hãy giữ trang mở.", 1);
  }
}
document.onvisibilitychange = () => {
  if (!audioSources && !native && document.hidden && rec)
    warn(
      "visibility",
      "Trang đã bị ẩn. Chrome có thể ngắt ghi âm. Hãy giữ trang này ở phía trước và dùng Màn hình đen.",
      1,
    );
  else {
    warn("visibility");
    wake();
  }
};
window.onbeforeunload = (e) => {
  if (!native && (rec || closing.size || pending.size)) {
    e.preventDefault();
    e.returnValue = true;
  }
};
let tap = 0;
const black = $("black");
$("dark").onclick = () => {
  tap = 0;
  history.pushState({ black: true }, "");
  black.hidden = false;
  document.querySelector("main").inert = true;
  wake();
  document.documentElement.requestFullscreen?.().catch(() => {});
};
function leaveBlack() {
  if (black.hidden) return;
  black.hidden = true;
  document.querySelector("main").inert = false;
  if (history.state?.black) history.back();
  if (document.fullscreenElement) document.exitFullscreen();
  if (!rec) lock?.release();
  if (follow) feed.scrollTop = feed.scrollHeight;
}
addEventListener("popstate", leaveBlack);
document.onfullscreenchange = () => {
  if (!document.fullscreenElement) leaveBlack();
};
document.onkeydown = (e) => {
  if (e.key === "Escape") leaveBlack();
};
black.onpointerup = () => {
  if (Date.now() - tap < 450) leaveBlack();
  tap = Date.now();
};
feed.onscroll = () => {
  follow = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40;
};
let brief;

function summaryEvent(event, value) {
  try {
    if (event === "stop") {
      haiku.checked = false;
      const old = brief;
      brief = null;
      old?.send(event, value);
      return;
    }
    if (event === "restore")
      haiku.checked = localStorage.getItem("haiku2:on:" + session.id) === "1";
    if (!brief && haiku.checked && session && rec) {
      const id = session.id;
      const { finals } = take;
      // Preserve event order while the optional module loads.
      const queue = [];
      const entry = { send: (...args) => queue.push(args) };
      brief = entry;
      import("./summary.mjs")
        .then(({ mount }) => {
          if (brief !== entry) return;
          entry.send = mount({
            id,
            mock,
            call,
            transcript: () => finals,
            clock: () => (native ? session.durationMs : duration()),
            title: () => title.value,
          });
          for (const args of queue) entry.send(...args);
        })
        .catch(() => {
          if (brief === entry) {
            brief = null;
            haiku.checked = false;
          }
        });
    }
    brief?.send(event, value);
  } catch {}
}
if (haiku) {
  haiku.onchange = () => {
    try {
      if (rec)
        summaryEvent(
          haiku.checked ? "on" : "off",
          native ? session.durationMs : duration(),
        );
    } catch {}
  };
}

function render(tokens) {
  const { finals, speakers } = take;
  try {
    for (const t of tokens)
      if (
        t.is_final &&
        !t.reconnect &&
        t.text &&
        !["<fin>", "<end>"].includes(t.text)
      )
        finals.push(t);
  } catch {}
  if (brief) summaryEvent("tokens");
  for (const n of take.interim) n.remove();
  take.interim = [];
  let row = take.last;
  for (const t of tokens) {
    if (t.reconnect) {
      const parent = row?.div || feed;
      const marker = el("small", "↻", parent, "marker");
      marker.title = "Mất mạng, đã gửi bù lúc " + stamp(t.start_ms);
      marker.setAttribute("aria-label", marker.title);
      take.last = row = null;
      continue;
    }
    const speaker = String(t.speaker ?? row?.speaker ?? 1);
    if (!row || row.speaker !== speaker) {
      const div = el(
        "div",
        "",
        feed,
        "row voice" + (((Number(speaker) - 1) % 3) + 1),
      );
      div.dataset.ms = t.start_ms;
      el("time", stamp(t.start_ms), div);
      const body = el("div", "", div);
      el("b", "Người " + speaker + " ", body);
      row = {
        speaker,
        div,
        body,
        text: body.appendChild(document.createTextNode("")),
      };
      if (!t.is_final) take.interim.push(div);
    }
    if (t.is_final) {
      row.text.appendData(t.text);
      take.last = row;
      speakers.add(speaker);
    } else take.interim.push(el("span", t.text, row.body));
  }
  $("people").textContent = speakers.size ? speakers.size + " người nói" : "";
  if (follow) feed.scrollTop = feed.scrollHeight;
}
let saveFailed = false;
function persist(promise, t = take) {
  t.writes.push(
    promise.catch(() => {
      t.failed = saveFailed = true;
      warn("storage", "Không thể lưu trên máy. Kiểm tra dung lượng.", 3);
      if (t === take) stop();
    }),
  );
}
function viewState() {
  return {
    last: null,
    finals: [],
    interim: [],
    speakers: new Set(),
    elapsed: 0,
    started: 0,
  };
}
function recording(session, taken) {
  const t = {
    session,
    taken,
    ...viewState(),
    writes: [],
    bytes: 0,
    index: 0,
    status: "Đang kết nối…",
  };
  const { id } = session;
  t.options = {
    input: audioSources?.input,
    id,
    onStatus(text) {
      t.status = text;
      if (t === take) {
        status = text;
        controls();
      }
    },
    onLimit() {
      t.limit = true;
      if (t === take) stop();
    },
    onToken(tokens) {
      const final = tokens.filter((token) => token.is_final);
      if (final.length) persist(io("tokens", "put", final, [id, t.index++]), t);
      if (t === take) render(tokens);
    },
    onChunk(blob, ext) {
      session.ext = ext;
      t.bytes += blob.size;
      persist(io("audio", "put", blob, [id, t.index++]), t);
      persist(save(session), t);
      if (t === take && t.bytes >= 48000000) {
        warn("limit", "Gần giới hạn tải audio. Đã dừng sớm.", 3);
        stop();
      }
    },
  };
  return t;
}
function activate(t) {
  take = t;
  session = t.session;
  status = t.status;
  warning.replaceChildren();
  feed.textContent = $("people").textContent = "";

  follow = true;
}
async function complete(t, finished) {
  try {
    await finished;
    await Promise.all(t.writes);
    if (t.failed) throw Error("Storage");
    t.session.recording = false;
    await save(t.session);
    run(t.session).catch(() => {
      saveFailed = true;
      controls();
    });
  } finally {
    t.release?.();
  }
}
function background(t, finished) {
  const id = t.session.id;
  closing.set(id, t.session);
  complete(t, finished)
    .catch(() => {
      if (latest?.s.id === id) $("saved").hidden = true;
      saveFailed = true;
      warn("previous", "Buổi trước lưu chưa xong. Mở Danh sách để thử lại.", 3);
    })
    .finally(() => {
      closing.delete(id);
      controls();
      refresh();
    });
}
function sidebarClock() {
  if (!$("current") || !$("elapsed")) return;
  $("current").textContent = title.value || title.placeholder;
  $("elapsed").textContent =
    $("status").textContent + " · " + $("clock").textContent;
}
title.addEventListener("input", sidebarClock);
let pauseTime, latest;
function health() {
  pauseTime = paused ? (pauseTime ?? performance.now()) : null;
  const offline = rec && (!navigator.onLine || /Mất mạng|nối lại/.test(status));
  const quiet = rec && audioSources?.input.quiet;
  const issues = [
    offline && "Mất mạng",
    quiet && "Không có tiếng",
    paused &&
      (performance.now() - pauseTime >= 300000
        ? "Đã tạm dừng 5 phút"
        : "Tạm dừng"),
  ]
    .filter(Boolean)
    .join(" · ");
  bar.classList.toggle("trouble", !!(offline || quiet));
  const network = $("network");
  network.hidden = !offline;
  if (offline)
    network.textContent = paused
      ? "Mất mạng. Đang tạm dừng."
      : "Mất mạng. GAH vẫn ghi tiếng trên máy, có mạng lại sẽ tự chép tiếp.";
  $("status").textContent =
    issues ||
    (status === "Đang ghi" && audioSources
      ? audioSources.input.id === "mic"
        ? "Đang ghi trực tiếp"
        : "Đang ghi online"
      : status || "Sẵn sàng");
  const armed = $("stop").classList.contains("armed");
  $("mini").classList.toggle("alert", armed || !!(offline || quiet));
  $("mini").textContent = armed
    ? "Bấm Dừng lần nữa để lưu"
    : rec
      ? $("clock").textContent + " · " + (issues || "Đang ghi")
      : "";
  sidebarClock();
}
setInterval(() => {
  if (rec) health();
}, 250);
function controls() {
  placeBar();
  audioSources?.update(!!rec, paused, busy);
  window.chrome?.webview?.postMessage(
    rec
      ? "gah-recording"
      : busy || closing.size || pending.size || saveFailed
        ? "gah-unsaved"
        : "gah-idle",
  );
  $("cut").hidden = !!native || !rec || tiny.matches;
  $("cut").disabled = busy;
  $("start").disabled = busy || !!rec;
  if (haiku) haiku.disabled = busy;
  $("newMeeting").hidden = busy || !!rec;
  title.disabled = busy;
  $("backend").disabled = $("code").disabled =
    mock || busy || !!rec || pending.size > 0 || closing.size > 0;
  $("pause").disabled = $("stop").disabled = busy || !rec;
  $("record").classList.toggle("recording", !!rec);
  $("record").classList.toggle("paused", paused);
  $("pause").ariaLabel = paused ? "Tiếp tục" : "Tạm dừng";
  $("pause").querySelector("span").textContent = paused
    ? "Tiếp tục"
    : "Tạm dừng";
  $("status").textContent = paused ? "Tạm dừng" : status || "Sẵn sàng";
  $("status").classList.toggle("live", !paused && status === "Đang ghi");
  health();
}
const activeUploads = new Map();
const renameKey = (s) =>
  "gah-rename:" + (s.type === "upload" ? s.job || s.renameId : s.startedAt);
function recordingTitle() {
  if (!rec || !session) return;
  try {
    const value = cleanTitle(title.value.trim()).trim();
    if (/ - live$/i.test(value) || value === session.title) return;
    session.title = value;
    session.base = uniqueBase(
      value,
      session.startedAt,
      take?.taken ?? new Set(),
    );
    if (native) localStorage.setItem(renameKey(session), value);
    else persist(save(session));
  } catch {
    // Keep the last valid name while the field is empty.
  }
}
title.oninput = recordingTitle;
const duration = () =>
  Math.min(
    18000000,
    Math.round(take.elapsed + (paused ? 0 : performance.now() - take.started)),
  );
function clock() {
  if (!native) session.durationMs = duration();
  const s = Math.floor(session.durationMs / 1000);
  $("clock").textContent = [
    Math.floor(s / 3600),
    Math.floor(s / 60) % 60,
    s % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  if (!native && s >= 18000) stop();
  sidebarClock();
}
$("start").onclick = async () => {
  if (!mock && (!settings.backend || !settings.code)) {
    page("settings");
    $("result").textContent = "Nhập URL và mã truy cập trước khi ghi.";
    return;
  }
  busy = true;
  controls();
  try {
    $("saved").hidden = true;
    if (!title.value.trim()) title.value = defaultTitle();
    const name = cleanTitle(title.value.trim());
    const startedAt = new Date().toISOString(),
      id = crypto.randomUUID();
    const taken = new Set((await io("sessions", "getAll")).map((s) => s.base));
    session = {
      id,
      title: name,
      startedAt,
      base: uniqueBase(name, startedAt, taken),
      durationMs: 0,
      recording: true,
    };
    if (native) {
      await attachNative(session, true);
      return;
    }
    activate(recording(session, taken));
    if (!(await claim(take))) throw Error("Lock");
    await save(session);
    rec = (mock ? demo : engine)(take.options);
    summaryEvent("on", 0);
    await rec.start();
    take.started = performance.now();
    clock();
    wake();
    tick = setInterval(clock, 250);
  } catch (e) {
    summaryEvent("stop");
    if (native) status = "";
    if (!native && rec && session && !take.bytes)
      await io("sessions", "delete", session.id);
    take?.release?.();
    rec = null;
    warn(
      "start",
      e.message === "INVALID_TITLE"
        ? "Tên cuộc họp không hợp lệ."
        : "Không thể ghi. Kiểm tra quyền mic, HTTPS và bộ nhớ.",
      1,
    );
  } finally {
    busy = false;
    controls();
  }
};
$("pause").onclick = async () => {
  busy = true;
  controls();
  try {
    if (native) return await (paused ? rec.resume() : rec.pause());
    if (paused) {
      await rec.resume();
      take.started = performance.now();
    } else {
      take.elapsed = duration();
      await rec.pause();
    }
    warn("pause");
    paused = !paused;
  } catch {
    warn("pause", "Không thể tạm dừng hoặc tiếp tục.", 1);
  } finally {
    busy = false;
    controls();
  }
};

const cutDialog = $("cutDialog");
$("cut").onclick = () => {
  if (!rec || busy || native) return;
  disarm();
  rec.prepareCut?.();
  $("cutInfo").textContent =
    "Lưu “" +
    session.title +
    "” (" +
    $("clock").textContent +
    ") và ghi tiếp cuộc mới ngay. Trong lúc hỏi, GAH vẫn đang ghi.";
  cutDialog.showModal();
};
$("cancelCut").onclick = () => cutDialog.close();
$("confirmCut").onclick = async () => {
  cutDialog.close();
  if (!rec || busy || native) return;
  busy = true;
  controls();
  const old = take,
    at = performance.now(),
    ms = duration();
  const name = defaultTitle(),
    startedAt = new Date().toISOString(),
    id = crypto.randomUUID();
  const taken = new Set([
    ...old.taken,
    session.base,
    ...remote.map((s) => s.base),
  ]);
  const next = recording(
    {
      id,
      title: name,
      startedAt,
      base: uniqueBase(name, startedAt, taken),
      durationMs: 0,
      recording: true,
    },
    taken,
  );
  const storage = (async () => {
    if (!(await claim(next))) throw Error("Lock");
    await save(next.session);
  })();
  storage.catch(() => {});
  try {
    const { finished } = await rec.cut(next.options, storage);
    old.session.durationMs = ms;
    const enabled = haiku?.checked;
    summaryEvent("stop", "cut");
    activate(next);
    take.started = at;
    title.value = name;
    if (haiku) haiku.checked = enabled;
    summaryEvent("on", 0);

    receipt(old.session, true);
    background(old, finished);
    clock();
  } catch {
    if (take === next) {
      warn("cut", "Đã cắt. Kiểm tra Danh sách.", 1);
      return;
    }
    storage
      .then(() => io("sessions", "delete", id))
      .catch(() => {})
      .finally(() => next.release?.());
    warn("cut", "Chưa cắt được. Vẫn ghi cuộc hiện tại.", 1);
  } finally {
    busy = false;
    controls();
    if (take.failed || take.limit || take.bytes >= 48000000) stop();
  }
};
function newMeeting() {
  warning.replaceChildren();
  page("record");
  summaryEvent("stop");
  attached?.detach();
  attached = rec = session = null;
  title.value = feed.textContent = $("people").textContent = status = "";
  title.placeholder = defaultTitle();
  $("clock").textContent = "00:00:00";
  paused = false;
  take = null;
  follow = true;
  disarm();
  controls();
}
$("newMeeting").onclick = () => {
  if (busy || rec) return;
  newMeeting();
  title.focus();
};
async function stop() {
  if (!rec || busy) return;
  cutDialog.close();
  disarm();
  summaryEvent("stop");
  clearInterval(tick);
  busy = true;
  status = "Đang lưu…";
  clock();
  controls();
  try {
    recordingTitle();
    await rec.stop();
    if (native) return;
    await complete(take);
    receipt(session, false);
    newMeeting();
  } catch {
    $("saved").hidden = true;
    warn("save", "Lưu chưa xong. Mở Danh sách để thử lại.", 3);
    saveFailed = true;
  } finally {
    take?.release?.();
    busy = false;
    if (!native) {
      rec = null;
      paused = false;
      status = "";
    }
    controls();
    lock?.release();
  }
}
const finish = $("finish");
let deadline = 0,
  resetTimer;
function disarm() {
  clearTimeout(resetTimer);
  deadline = 0;
  $("stop").classList.remove("armed");
  health();
  finish.close();
}
$("stop").onclick = () => {
  if (!tiny.matches) {
    $("stopTime").textContent = "Đã ghi " + $("clock").textContent + ".";
    return finish.showModal();
  }
  if (performance.now() < deadline) return stop();
  deadline = performance.now() + 3000;
  $("stop").classList.add("armed");
  health();
  navigator.vibrate?.(40);
  resetTimer = setTimeout(disarm, 3000);
};
$("cancel").onclick = disarm;
$("save").onclick = stop;
function resizeControls() {
  disarm();
  if (tiny.matches) {
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    page("record");
  }
  controls();
}
tiny.onchange = resizeControls;
resizeControls();
addEventListener("resize", () => {
  if (follow) feed.scrollTop = feed.scrollHeight;
});
function receipt(s, cut) {
  latest = { s };
  const box = $("saved");
  box.hidden = false;
  box.replaceChildren();
  const info = el("div", "", box);
  el(
    "strong",
    (cut ? "Đã cắt" : "Đã lưu") +
      " “" +
      s.title +
      "”" +
      (cut ? ", " + stamp(s.durationMs) : ""),
    info,
  );
  el("div", "Đang lưu trên máy…", info, "uploadState");
  el("button", "Thử tải lại", box, "retry").onclick = async () => {
    const current = await io("sessions", "get", s.id);
    if (current) await run(current);
  };
  el("button", "Mở bản chép", box).onclick = () => openText(s);
  progress(s);
}
function progress(s) {
  if (latest?.s.id !== s.id) return;
  const t = transfers.get(s.id);
  const failed = !native && !t && !!s.error;
  $("saved").classList.toggle("error", failed);
  $("saved").querySelector(".retry").hidden = !failed;
  $("saved").querySelector(".uploadState").textContent = failed
    ? "Chưa tải lên Drive được. Bản ghi vẫn còn trên máy này."
    : t
      ? t.phase === "submit"
        ? "Đang xác nhận trên Drive…"
        : "Đang tải lên Drive " + (t.percent ?? 0) + "%"
      : s.confirmed || s.audio || s.fileId
        ? "Đã lên Drive."
        : "Đang lưu trên máy…";
}
async function run(s) {
  if (pending.has(s.id)) return;
  if (
    s.recording &&
    navigator.locks &&
    (await navigator.locks.query()).held.some(
      (l) => l.name === "record-" + s.id,
    )
  )
    return;
  activeUploads.set(s.id, s);
  pending.add(s.id);
  transfers.set(s.id, { phase: "upload", percent: 0 });
  progress(s);
  refresh();
  controls();
  try {
    if (s.recording) await io("pcm", "delete", range(s.id));
    s.recording = false;
    await save(s);
    await sync(s, (phase, percent) => {
      transfers.set(s.id, { phase, percent });
      progress(s);
      refresh();
    });
    if (mock) setTimeout(() => refresh(true), 2200);
  } catch {
    s.error = "Chưa tải lên Drive được.";
  } finally {
    activeUploads.delete(s.id);
    transfers.delete(s.id);
    progress(s);
    pending.delete(s.id);
    controls();
    if (!$("library").hidden || localStorage.getItem(renameKey(s)))
      refresh(!!s.error || !mock);
  }
}
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
let deleting = false;
function blocked(s) {
  return (
    s.recording ||
    pending.has(s.id) ||
    imports.has(s) ||
    (!s.sessionId && !s.id) ||
    (!s.standard && ["pending", "cleanup", "submitting"].includes(s.status))
  );
}
let renameRevision = 0;
async function renameMeeting(row, value) {
  const rows = await io("sessions", "getAll");
  const s =
    (row.id &&
      (activeUploads.get(row.id) ||
        closing.get(row.id) ||
        (session?.id === row.id && session) ||
        rows.find((r) => r.id === row.id))) ||
    row;
  const taken = new Set(
    [...rows, ...imports, ...remote]
      .filter(
        (r) =>
          r !== s &&
          (!s.id || s.id !== r.id) &&
          (!s.sessionId || s.sessionId !== r.sessionId),
      )
      .map((r) => r.base),
  );
  let change;
  const legacy =
    !s.id &&
    !s.sessionId &&
    !s.job &&
    !imports.has(s) &&
    (s.live || s.standard || s.audio);
  if (!mock && (s.sessionId || legacy)) {
    change = await call("renameSession", {
      sessionId: s.sessionId || "drive:" + legacy,
      newTitle: value,
    });
    localStorage.removeItem(renameKey(s));
  } else {
    if (!s.id && !s.job && !imports.has(s)) throw Error("UNKNOWN_SESSION");
    change = { title: value, base: uniqueBase(value, s.startedAt, taken) };
    if (!mock && (s.job || imports.has(s) || activeUploads.has(s.id))) {
      if (s.type === "upload" && !s.job) s.renameId ??= crypto.randomUUID();
      localStorage.setItem(renameKey(s), value);
    }
  }
  renameRevision++;
  Object.assign(s, change);
  if (s === session) {
    title.value = s.title;
    sidebarClock();
  }
  if (s.id) await save(s);
  for (const other of [...jobs, ...remote, ...imports]) {
    if (s.sessionId && s.sessionId === other.sessionId)
      Object.assign(other, change);
  }
  await refresh();
}

function editTitle(s) {
  const dialog = $("rename"),
    input = $("newTitle"),
    submit = $("saveRename");
  input.value = s.title || s.base.slice(9);
  $("renameError").textContent = "";
  $("cancelRename").onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (submit.disabled) e.preventDefault();
  };
  $("renameForm").onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = $("cancelRename").disabled = true;
    try {
      const value = cleanTitle(input.value.trim()).trim();
      if (/ - live$/i.test(value)) throw Error("INVALID_TITLE");
      await renameMeeting(s, value);
      dialog.close();
    } catch (err) {
      $("renameError").textContent =
        err.message === "INVALID_TITLE"
          ? "Nhập tên hợp lệ, không kết thúc bằng “ - live”."
          : err.message === "UNKNOWN_SESSION"
            ? "Không tìm thấy mã phiên."
            : "Chưa đổi được tên. Vui lòng thử lại.";
    } finally {
      submit.disabled = $("cancelRename").disabled = false;
    }
  };
  dialog.showModal();
  input.select();
}

let openMenu;
function revealDelete(s, root, line) {
  const row = root.parentElement;
  const more = el("button", "•••", line, "more");
  more.setAttribute("aria-label", "Tùy chọn buổi họp");
  const menu = el("div", "", row, "rowMenu");
  const rename = el("button", "Đổi tên", menu);
  rename.onclick = () => {
    reveal(false);
    editTitle(s);
  };
  const remove = el("button", "Xóa", menu, "danger");
  remove.hidden = blocked(s);
  function reveal(open) {
    if (open) openMenu = s.base;
    else if (openMenu === s.base) openMenu = null;
    menu.hidden = !open;
    row.classList.toggle("show", open);
    more.setAttribute("aria-expanded", String(open));
    remove.tabIndex = open ? 0 : -1;
    remove.setAttribute("aria-hidden", String(!open));
  }
  reveal(openMenu === s.base);
  more.onclick = () => reveal(!row.classList.contains("show"));
  root.oncontextmenu = (e) => {
    e.preventDefault();
    reveal(true);
  };
  let start;
  root.onpointerdown = (e) => {
    start = e;
    if (e.target === root) root.setPointerCapture(e.pointerId);
  };
  root.onpointerup = (e) => {
    if (!start || e.pointerId !== start.pointerId) return;
    const dx = e.clientX - start.clientX;
    if (
      Math.abs(dx) > 40 &&
      Math.abs(dx) > Math.abs(e.clientY - start.clientY)
    ) {
      reveal(dx < 0);
      root.addEventListener("click", cancelClick, {
        capture: true,
        once: true,
      });
      setTimeout(
        () => root.removeEventListener("click", cancelClick, true),
        350,
      );
    }
  };
  function cancelClick(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  remove.onclick = () => {
    $("eraseTitle").textContent =
      "Xóa buổi họp " + (s.title || s.base.slice(9)) + "?";
    $("keep").onclick = () => {
      $("erase").close();
      reveal(false);
    };
    $("trash").onclick = async () => {
      $("erase").close();
      if (deleting || blocked(s)) return;
      deleting = true;
      ++revision;
      $("cards").inert = true;
      $("notice").textContent = "Đang xóa…";
      try {
        const body = { sessionId: s.sessionId };
        if (s.sessionId) {
          if (native) await native("checkDelete", body);
          try {
            const result = await call("deleteSession", body);
            if (!result.deleted) throw Error();
          } catch (e) {
            if (e.message !== "UNKNOWN_SESSION") throw e;
          }
          if (native) {
            const result = await native("delete", body);
            if (result.id && result.id === session?.id) {
              attached?.detach();
              feed.textContent = "";
              status = "";
              controls();
            }
          }
          remote = remote.filter((r) => r.sessionId !== s.sessionId);
        }
        if (s.id) {
          await deleteLocal(s.id);
          if (session?.id === s.id) feed.textContent = "";
        }
        if (
          latest &&
          (latest.s.id === s.id ||
            (s.sessionId && latest.s.sessionId === s.sessionId))
        ) {
          latest = null;
          $("saved").replaceChildren();
          $("saved").hidden = true;
        }
        document.querySelector("pre").textContent = "";
        $("notice").textContent = "";
      } catch (e) {
        $("notice").textContent =
          e.message === "PROCESSING"
            ? "Đang xử lý bản chuẩn, chưa thể xóa."
            : e.message === "Android"
              ? "Kiểm tra phiên tải lên và cập nhật ứng dụng Android trước khi xóa."
              : "Chưa xóa xong. Hãy thử lại.";
      } finally {
        deleting = false;
        $("cards").inert = false;
        await refresh();
      }
    };
    $("erase").showModal();
  };
}
const transfers = new Map(),
  clocks = new Map(),
  attempted = new Set();
let detail;
function show(s) {
  detail = s;
  $("transfer").showModal();
  refresh();
}
function card(s, modal = false) {
  const root = el(
    "article",
    "",
    modal ? $("transferCard") : el("div", "", $("cards"), "swipe"),
  );
  const line = el("div", "", root, "line");
  const heading = el("h2", "", line);
  heading.textContent = s.title || s.base.slice(9);
  const key = s.sessionId || s.id || s;
  const current = { ...s, ...transfers.get(s.id) };
  if (transfers.has(s.id)) current.error = "";
  if (current.status === "pending" && !clocks.has(key))
    clocks.set(key, Date.now());
  const [label, value, hint] = stage(
    current,
    clocks.get(key) ?? Date.now(),
    mock && clocks.has(key)
      ? clocks.get(key) + (Date.now() - clocks.get(key)) * 15
      : Date.now(),
  );
  el("small", rec && s.id && s.id === session?.id ? "Đang ghi" : label, line);
  if (value !== undefined) {
    const bar = el("progress", "", root);
    bar.max = 100;
    if (value !== null) bar.value = value;
    bar.setAttribute("aria-label", label);
  }
  if (hint) el("p", hint, root, "eta");
  el(
    "p",
    (s.type === "upload" ? "Tệp tải lên　·　" : "") +
      s.base.slice(0, 8).replace(/(....)(..)(..)/, "$3/$2/$1") +
      "　·　" +
      (s.durationMs != null ? stamp(s.durationMs) : "Chưa rõ thời lượng"),
    root,
  );
  if (!modal) revealDelete(s, root, line);
  const actions = modal
    ? el("div", "", root, "actions")
    : root.parentElement.querySelector(".rowMenu");
  if (s.standard || s.live || (s.id && s.type !== "upload"))
    el(
      "button",
      s.standard ? "Mở bản chép chuẩn" : "Mở bản chép",
      line,
      "primary",
    ).onclick = () => openText(s, true);

  const button = (text, fn) => (el("button", text, actions).onclick = fn);
  function drive(text, id, view = false) {
    const link = el("a", text, actions);
    link.href =
      "https://drive.google.com/" +
      (view ? "open?id=" : "uc?export=download&id=") +
      encodeURIComponent(id);
    link.target = "_blank";
    link.rel = "noopener";
  }
  if (s.id && s.type !== "upload") {
    const txt = async () =>
      transcript(s, (await chunks("tokens", s.id)).flat(), true);
    if (s.standard) button("Bản chép trực tiếp", () => openText(s));
    button("Tải chữ (TXT)", async () =>
      download(new Blob([await txt()]), s.base + " - live.txt"),
    );
    if (!s.removed && s.ext)
      button("Tải tiếng", async () =>
        download(await audio(s), s.base + "." + s.ext),
      );
    if (s.confirmed && !s.removed && s.ext)
      button("Xóa audio trên máy", async () => {
        if (await ask("Xóa bản audio trên máy?")) {
          await removeAudio(s);
          refresh();
        }
      });
    if (
      !pending.has(s.id) &&
      !closing.has(s.id) &&
      s.id !== (rec && session.id) &&
      ["Lỗi", "Đang ghi dở", "Chờ tải lên"].includes(state(s))
    )
      button("Thử lại", () => (needsFinalize(s) ? submit(s) : run(s)));
  } else if (s.live) {
    if (s.standard) drive("Bản chép trực tiếp", s.live, true);
    drive("Tải chữ (TXT)", s.live);
  }
  if (s.audio && (!s.id || s.removed) && !mock) drive("Tải tiếng", s.audio);
  if (s.standard) {
    drive("Tải TXT chuẩn", s.standard);
  }
  if (
    !s.id &&
    !s.phase &&
    !s.standard &&
    (s.error || ["failed", "uploaded", "uploading"].includes(s.status))
  ) {
    button("Thử lại", async () => {
      if (!s.sessionId || !(s.audio || s.fileId)) {
        imports.delete(s);
        $("transfer").close();
        $("pick").click();
        return;
      }
      await submit(s);
      refresh(true);
    });
  }
}
async function submit(s) {
  attempted.add(s.sessionId);
  s.error = "";
  s.phase = "submit";
  if (s.id) transfers.set(s.id, { phase: "submit" });
  refresh();
  try {
    Object.assign(
      s,
      await call("finalizeSession", {
        sessionId: s.sessionId,
        fileId: s.fileId || s.audio,
      }),
    );
    s.synced = true;
    clocks.delete(s.sessionId);
  } catch (e) {
    s.error = "Không gửi được Soniox.";
  } finally {
    s.phase = null;
    if (s.id) {
      transfers.delete(s.id);
      await save(s);
    }
    refresh();
  }
}
$("close").onclick = () => page(returnPage || "record");
addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    !$("reader").hidden &&
    !document.querySelector("dialog[open]")
  )
    $("close").click();
});
function readText(s, text) {
  if ($("reader").hidden)
    returnPage = document.querySelector("section:not([hidden])").id;
  $("readTitle").textContent = s.title || s.base.slice(9);
  document.querySelector("pre").textContent = text;
  selected = s.base;
  page("reader");
  $("reader").scrollTop = 0;
  $("transfer").close();
  refresh();
}
const imports = setupImport($, refresh, native, show);
let remote = [],
  jobs = [],
  revision = 0,
  polling = false;
async function openText(s, standard = false) {
  if (s.nativeText !== undefined) {
    readText(s, s.nativeText || "Chưa có lời chép trực tiếp.");
    return;
  }
  const local = s.id && s.type !== "upload";
  if ((standard && s.standard) || !local) {
    const id = s.standard && (standard || !s.live) ? s.standard : s.live;
    if (id)
      window.open(
        "https://drive.google.com/open?id=" + encodeURIComponent(id),
        "_blank",
        "noopener",
      );
    else page("library");
    return;
  }
  readText(s, transcript(s, (await chunks("tokens", s.id)).flat(), true));
}
const fold = (text) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("đ", "d");
$("search").oninput = () => refresh();
function recent(all) {
  const list = document.createDocumentFragment();
  for (const [i, s] of all.slice(0, 12).entries()) {
    const b = el("button", "", list);
    el("strong", s.title || s.base.slice(9), b);
    const date = s.base.slice(0, 8).replace(/(....)(..)(..)/, "$3/$2/$1");
    el(
      "small",
      date +
        " · " +
        (s.durationMs == null ? "Chưa rõ thời lượng" : stamp(s.durationMs)),
      b,
    );
    b.classList.toggle("active", selected === s.base);
    b.onclick = () => {
      selected = s.base;
      recent(all);
      openText(s, !s.id);
    };
  }
  $("recent").replaceChildren(list);
}
async function refresh(poll = false) {
  if (deleting) return;
  const rev = ++revision;
  const rows = await io("sessions", "getAll");
  if (rev !== revision && !poll) return;
  const all = [...imports, ...rows];
  for (const r of [...jobs, ...remote]) {
    if (
      !all.some(
        (s) =>
          (s.job && s.job === r.job) ||
          (s.sessionId && s.sessionId === r.sessionId),
      )
    )
      all.push(r);
  }
  $("cards").textContent = "";
  all
    .sort((a, b) =>
      (b.startedAt || b.base)
        .replaceAll("-", "")
        .localeCompare((a.startedAt || a.base).replaceAll("-", "")),
    )
    .filter((s) =>
      fold(s.title || s.base).includes(fold($("search").value.trim())),
    )
    .forEach((s) => card(s));
  if (!$("cards").children.length && $("search").value)
    $("cards").textContent = "Không có buổi họp nào khớp tên này.";
  try {
    recent(all);
  } catch {
    /* Optional navigation */
  }
  if (!all.length) el("p", "Chưa có buổi họp nào.", $("cards"));
  if ($("transfer").open) {
    $("transferCard").textContent = "";
    card(
      all.find(
        (s) =>
          s === detail || (s.sessionId && s.sessionId === detail.sessionId),
      ) || detail,
      true,
    );
  }
  if (!poll || polling || (!mock && !settings.backend)) return;
  const nameRevision = renameRevision;
  polling = true;
  try {
    const list = (await call("listSessions")).sessions;
    if (nameRevision !== renameRevision) return;
    for (const item of imports) {
      if ((item.job || item.renameId) && localStorage.getItem(renameKey(item)))
        continue;
      const match = list.find(
        (r) => r.sessionId && r.sessionId === item.sessionId,
      );
      if (
        match &&
        !item.phase &&
        (item.synced || match.audio || match.standard)
      )
        imports.delete(item);
    }
    for (const r of list) {
      const old = remote.find((x) => x.sessionId === r.sessionId);
      if (old?.error && !r.standard && r.status === old.status)
        r.error = old.error;
    }
    for (const item of list) {
      if (!item.sessionId) continue;
      const source =
        item.type === "upload"
          ? [...imports, ...jobs].find(
              (r) => r.sessionId === item.sessionId && (r.job || r.renameId),
            )
          : item.startedAt && item;
      const queued = source && localStorage.getItem(renameKey(source));
      if (queued) {
        Object.assign(
          item,
          await call("renameSession", {
            sessionId: item.sessionId,
            newTitle: queued,
          }),
        );
        if (localStorage.getItem(renameKey(source)) === queued)
          localStorage.removeItem(renameKey(source));
      }
      for (const row of [...rows, ...imports, ...jobs]) {
        if (row.sessionId !== item.sessionId || row.base === item.base)
          continue;
        row.base = item.base;
        row.title = item.base.slice(9);
        if (row.id && !pending.has(row.id)) await save(row);
      }
    }
    remote = list;
    let missed = false;
    for (const s of [
      ...rows,
      ...list.filter((r) => !rows.some((t) => t.sessionId === r.sessionId)),
    ]) {
      if (
        !s.sessionId ||
        pending.has(s.id) ||
        s.recording ||
        s.standard ||
        s.status === "completed" ||
        [...imports, ...jobs].some(
          (t) => t.sessionId === s.sessionId && t.phase,
        )
      )
        continue;
      const match = list.find((r) => r.sessionId === s.sessionId);
      if (
        !s.id &&
        !["uploading", "pending", "uploaded", "submitting", "cleanup"].includes(
          s.status,
        ) &&
        !(s.status === "failed" && s.audio)
      )
        continue;
      const update = await call("getSessionStatus", {
        sessionId: s.sessionId,
      }).catch(() => null);
      if (!update) {
        missed = true;
        continue;
      }
      if (nameRevision !== renameRevision) return;
      if (pending.has(s.id) || deleting) continue;
      const expired = match?.status === "failed" && !match.audio;
      Object.assign(s, match, update);
      if (expired && update.status === "uploading") s.status = "failed";
      if (match?.audio && !s.audio) s.audio = match.audio;
      if (match?.standard) s.standard = match.standard;
      if (s.audio && update.audio) s.confirmed = true;
      if (s.standard || ["pending", "completed", "cleanup"].includes(s.status))
        s.error = "";
      if (needsFinalize(s) && !attempted.has(s.sessionId)) await submit(s);
      if (s.id) await save(s);
    }
    $("notice").textContent = missed
      ? "Chưa cập nhật được một số phiên. Sẽ thử lại."
      : "";
  } catch {
    $("notice").textContent =
      "Không cập nhật được Drive. Vẫn xem được bản trên máy.";
  } finally {
    polling = false;
    refresh();
  }
}
refresh(mock || !!settings.backend).catch(() => {});
setInterval(() => {
  if (!$("library").hidden || $("transfer").open) refresh(true);
}, 20000);
if (mock)
  setInterval(() => {
    if ([...imports].some((s) => s.status === "pending")) refresh();
  }, 350);
if (native) {
  const bar = $("retryBar"), retry = $("retryNow");
  const requested = new Map(), waitingSince = new Map();
  let sending = false;
  function renderRetry(next) {
    for (const [id, previous] of requested) {
      const job = next.find((j) => j.job === id);
      if (!job || job.failedAt !== previous.failedAt || (previous.running && !job.running))
        requested.delete(id);
      else if (job.running) previous.running = true;
    }
    const queued = next.filter((j) => j.phase === "waiting" && !j.running);
    for (const id of waitingSince.keys())
      if (!queued.some((j) => j.job === id)) waitingSince.delete(id);
    const now = Date.now();
    const waiting = queued.filter((j) => {
      if (!waitingSince.has(j.job)) waitingSince.set(j.job, now);
      return j.failedAt || now - waitingSince.get(j.job) > 10000;
    });
    const failed = waiting.filter((j) => j.failedAt || j.reason || j.attempts || !j.canRetry);
    const active = next.some((j) => j.running && j.canRetry && j.failedAt);
    const locked = sending || requested.size > 0 || (!waiting.length && active);
    bar.hidden = !waiting.length && !locked;
    retry.hidden = !locked && !waiting.some((j) => j.canRetry);
    retry.disabled = locked;
    retry.textContent = locked ? "Đang gửi…" : "Gửi lại ngay";
    bar.firstElementChild.textContent = waiting.length
      ? failed.length
        ? failed.length + " cuộc chưa gửi được · " + retryLabel(failed[0].reason)
        : waiting.length + " cuộc đang chờ gửi"
      : "Đang gửi lại bản ghi";
  }
  retry.onclick = async () => {
    const pending = jobs.filter((j) => j.canRetry && !j.running);
    sending = true;
    for (const j of pending) requested.set(j.job, { failedAt: j.failedAt });
    renderRetry(jobs);
    try {
      const credentials = pending.some((j) => j.reason === "DENIED")
        ? { backend: settings.backend, code: settings.code } : {};
      await native("retry", credentials);
    } catch {
      requested.clear();
    } finally {
      sending = false;
      renderRetry(jobs);
    }
  };
  const check = async () => {
    try {
      const next = (await native("transfers")).jobs;
      renderRetry(next);
      if (latest?.s.nativeText !== undefined) {
        const job = next.find((j) => j.job === latest.s.id);
        if (job) latest.tracked = true;
        if (job || latest.tracked)
          $("saved").querySelector(".uploadState").textContent = !job
            ? "Đã lên Drive."
            : job.phase === "waiting"
              ? retryLabel(job.reason)
              : "Đang tải lên Drive " + job.percent + "%";
      }
      const changed = jobs.some((j) => !next.some((n) => n.job === j.job));
      for (const j of next) {
        const match =
          j.sessionId && remote.find((r) => r.sessionId === j.sessionId);
        j.title =
          localStorage.getItem(renameKey(j)) || match?.base.slice(9) || j.title;
        j.base = uniqueBase(j.title, j.startedAt, new Set());
      }
      if (changed || next.length) {
        jobs = next;
        refresh(
          changed ||
            next.some((j) => j.sessionId && localStorage.getItem(renameKey(j))),
        );
      }
      setTimeout(check, 1000);
    } catch {} // Earlier APKs have no background progress bridge.
  };
  check();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh(true);
});
function ask(message) {
  const d = $("ask");
  d.querySelector("p").textContent = message;
  d.returnValue = "";
  d.children[1].onclick = () => d.close("");
  d.lastElementChild.onclick = () => d.close("yes");
  return new Promise((resolve) => {
    d.onclose = () => resolve(d.returnValue === "yes");
    d.showModal();
  });
}
async function cleanup(all = false) {
  for (const s of await io("sessions", "getAll")) {
    if (
      s.confirmed &&
      s.audio &&
      s.ext &&
      !s.removed &&
      (all || Date.now() - Date.parse(s.startedAt) >= 7 * 86400000)
    )
      await removeAudio(s);
  }
}
$("clean").onclick = async () => {
  if (await ask("Xóa audio trên máy của các buổi đã được Drive xác nhận?")) {
    await cleanup(true);
    refresh();
  }
};
sidebarClock();
const old = (await io("sessions", "getAll")).filter(
  (s) =>
    s.confirmed &&
    s.ext &&
    !s.removed &&
    Date.now() - Date.parse(s.startedAt) >= 7 * 86400000,
);
if (
  old.length &&
  (await ask(
    "Xóa audio trên máy của " +
      old.length +
      " buổi đã tải lên từ 7 ngày trước?",
  ))
)
  await cleanup();
for (const s of await io("sessions", "getAll")) {
  if (s.recording) {
    if (
      navigator.locks &&
      (await navigator.locks.query()).held.some(
        (l) => l.name === "record-" + s.id,
      )
    )
      continue;
    if (await ask("Tiếp tục lưu buổi “" + s.title + "”?")) {
      run(s);
      page("library");
    }
  }
}

let attached;
async function attachNative(s, fresh) {
  attached?.detach();
  session = s;
  title.value = localStorage.getItem(renameKey(s)) || s.title;
  warning.replaceChildren();
  feed.textContent = "";
  take = viewState();
  paused = false;
  follow = true;
  status = "Đang kết nối…";
  let replayed = false;
  rec = attached = nativeEngine(
    {
      id: s.id,
      onToken: render,
      onStatus(text) {
        status = text;
        controls();
      },
      onState(state) {
        session.durationMs = state.durationMs;
        if (state.active && !replayed) {
          replayed = true;
          summaryEvent("ready");
        }
        clock();
        paused = state.active && state.paused;
        if (!state.active) {
          receipt({ ...session, nativeText: feed.innerText }, false);
          return newMeeting();
        }
        controls();
      },
    },
    native,
  );
  summaryEvent(fresh ? "on" : "restore", 0);
  await rec.start(
    fresh
      ? {
          title: s.title,
          startedAt: s.startedAt,
          backend: settings.backend,
          code: settings.code,
        }
      : null,
  );
}
if (native) {
  busy = true;
  controls();
  try {
    const latest = await native("read");
    if (latest.id && latest.active) await attachNative(latest, false);
  } catch {
    warn("native", "Không thể đọc buổi họp trên máy.", 1);
  } finally {
    busy = false;
    controls();
  }
}
