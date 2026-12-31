import { stamp } from "./core.mjs";

const safe =
  (fn) =>
  (...args) => {
    try {
      return fn(...args);
    } catch {}
  };
const seconds = (moc) =>
  moc
    .replace(/[\[\]]/g, "")
    .split(":")
    .reduce((a, b) => a * 60 + Number(b), 0);

const FROM_START = true;
const SHOW_NOW = false;
const MIN = 60000,
  STEP = 15 * MIN;
const end = (t) => t.end_ms ?? t.start_ms ?? 0;
const boundary = (ms) => Math.floor(ms / STEP) * STEP;

function checked(s) {
  if (typeof s?.dang_ban !== "string" || !Array.isArray(s.y)) throw Error();
  const timed = (r) =>
    typeof r?.moc === "string" && /^\[?(?:\d+:)?\d+:[0-5]\d\]?$/.test(r.moc);
  for (const topic of s.y) {
    if (!timed(topic) || typeof topic.tieu_de !== "string") throw Error();
    for (const rows of [topic.dien_bien, topic.da_chot, topic.viec])
      if (
        !Array.isArray(rows) ||
        !rows.every((r) => timed(r) && typeof r.noi_dung === "string")
      )
        throw Error();
  }
  return s;
}

// Character positions survive replay in smaller batches and allow a sentence
// boundary inside a single final token. Times always refer to recording audio.
function index(finals, from) {
  const rows = [];
  let pos = 0,
    speaker = 1;
  for (const t of finals) {
    const start = t.start_ms ?? 0;
    speaker = t.speaker ?? speaker;
    if (start < from) continue;
    rows.push({
      start,
      end: end(t),
      speaker: String(speaker),
      text: t.text,
      pos,
    });
    pos += t.text.length;
  }
  return rows;
}

function cutAt(rows, after, until) {
  let last, sentence, change;
  for (const [i, r] of rows.entries()) {
    if (r.end > until) break;
    if (r.pos + r.text.length <= after) continue;
    if (r.pos > after && rows[i - 1]?.speaker !== r.speaker)
      change = { cut: r.pos, ms: rows[i - 1].end };
    last = { cut: r.pos + r.text.length, ms: r.end };
    for (const m of r.text.matchAll(/[.?!…]+[”"’')\]]*/g)) {
      const n = m.index + m[0].length;
      if (r.pos + n <= after) continue;
      const before = r.text[m.index - 1] ?? rows[i - 1]?.text.at(-1);
      const next = r.text[n] ?? rows[i + 1]?.text[0];
      if (m[0] === "." && /\d/.test(before) && /\d/.test(next)) continue;
      sentence = { cut: r.pos + n, ms: r.end };
    }
  }
  if (!last) return null;
  if (sentence && sentence.ms >= until - 2 * MIN) return sentence;
  return change && change.ms >= until - 2 * MIN ? change : last;
}

function format(rows, start, stop, since = 0) {
  const lines = [];
  for (const r of rows) {
    if (r.pos >= stop) break;
    if (r.start < since || r.pos + r.text.length <= start) continue;
    const text = r.text.slice(Math.max(0, start - r.pos), stop - r.pos);
    if (lines.at(-1)?.speaker === r.speaker) lines.at(-1).text += text;
    else lines.push({ ...r, text });
  }
  return lines
    .filter((r) => r.text.trim())
    .map(
      (r) =>
        "[" +
        stamp(r.start) +
        "] Speaker " +
        r.speaker +
        ": " +
        r.text.trim().replace(/[\r\n]+/g, " "),
    )
    .join("\n");
}

function part(rows, cursor, target) {
  let point = target;
  let transcript = format(rows, cursor.cut, point.cut);
  if (transcript.length > 120000) {
    // Prefer whole blocks. Even a single unusually dense block must fit.
    let best;
    for (let at = boundary(target.ms); at > cursor.ms; at -= STEP) {
      const candidate = cutAt(rows, cursor.cut, at);
      if (
        candidate &&
        format(rows, cursor.cut, candidate.cut).length <= 120000
      ) {
        best = candidate;
        break;
      }
    }
    if (!best) {
      let lo = cursor.cut,
        hi = target.cut;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (format(rows, cursor.cut, mid).length <= 120000) lo = mid;
        else hi = mid;
      }
      const row = rows.find((r) => r.pos + r.text.length >= lo);
      if (/[\uD800-\uDBFF]/.test(row.text[lo - row.pos - 1])) lo--;
      best = { cut: lo, ms: row.end };
    }
    point = best;
    transcript = format(rows, cursor.cut, point.cut);
  }
  const overlap = format(rows, 0, cursor.cut, cursor.ms - MIN)
    .slice(-6000)
    .replace(/^[\uDC00-\uDFFF]/, "");
  return { point, transcript, overlap };
}

function fake({ previous, transcript }) {
  const y = previous?.y.slice() ?? [];
  for (const line of transcript.split("\n")) {
    const moc = line.slice(1, line.indexOf("]"));
    const noi_dung = line.slice(line.indexOf(": ") + 2);
    y.push({
      moc,
      tieu_de: "Trao đổi lúc " + moc,
      dien_bien: [{ moc, noi_dung }],
      da_chot: [],
      viec: [],
    });
  }
  return { s: { dang_ban: "", y } };
}

export function controller({
  id,
  call,
  title,
  mock,
  storage,
  transcript,
  clock,
  paint,
  now = Date.now,
  fromStart = FROM_START,
}) {
  const key = "haiku2:" + id,
    flag = "haiku2:on:" + id;
  let s = { on: false, block: { cut: 0, ms: 0, state: null }, shown: null };
  safe(() => {
    const old = JSON.parse(storage.getItem(key));
    if (
      !Number.isInteger(old?.block?.cut) ||
      !Number.isFinite(old.at) ||
      !Number.isFinite(old.from)
    )
      return;
    if (old.block.state) checked(old.block.state);
    if (old.shown) checked(old.shown.state);
    s = old;
  })();
  let generation = 0,
    busy = false,
    stopped = false,
    ready = true,
    immediate = false;
  let retryAt = 0,
    failures = 0,
    retryManual = false,
    notice = "";
  const save = safe(() => storage.setItem(key, JSON.stringify(s)));
  const draw = safe(() => paint(s, busy || !ready, retryAt, notice));

  function due(finals) {
    const elapsed = clock();
    let at = boundary(elapsed);
    if (at > s.at && elapsed < at + 15000 && !(finals.at(-1)?.start_ms > at))
      at -= STEP;
    return at > s.at ? at : 0;
  }
  async function run(manual = false) {
    if (!ready || stopped || !s.on || busy || (!manual && retryAt > now()))
      return;
    const finals = transcript();
    const at = manual ? 0 : due(finals);
    if (!at && !manual && !immediate && !retryManual) return;
    const rows = index(finals, s.from);
    const until = at || rows.at(-1)?.end || 0;
    const target = cutAt(rows, s.block.cut, until);
    if (!at || until >= end(finals.at(-1) ?? {})) immediate = false;
    if (!target || (!at && target.cut <= (s.shown?.cut ?? 0))) {
      if (at) {
        s.at = at;
        notice = "";
        save();
      }
      retryManual = false;
      retryAt = failures = 0;
      if (manual) notice = "Chưa có lời mới";
      draw();
      return;
    }
    // Manual results never become the starting point for the next block.
    const epoch = generation;
    busy = true;
    notice = "";
    draw();
    try {
      let cursor = s.block;
      const name = title();
      while (cursor.cut < target.cut) {
        const { point, transcript, overlap } = part(rows, cursor, target);
        if (!transcript) break;
        const body = {
          topics: true,
          title: name,
          previous: cursor.state,
          overlap,
          transcript,
        };
        const result = mock ? fake(body) : await call("summarize", body);
        if (epoch !== generation) return;
        cursor = { ...point, state: checked(result.s) };
        if (at) {
          s.block = cursor;
          if (cursor.cut < target.cut) save();
        }
      }
      if (at) s.at = at;
      if (cursor.state) s.shown = cursor;
      failures = retryAt = 0;
      retryManual = false;
      save();
    } catch {
      if (epoch === generation) {
        retryAt = now() + Math.min(300000, 30000 * 2 ** failures++);
        retryManual = !at;
      }
    } finally {
      busy = false;
      if (!stopped) {
        draw();
        if (s.on && !retryAt && (immediate || due(transcript())))
          queueMicrotask(() => send("tick"));
      }
    }
  }
  const send = safe((event, value) => {
    if (stopped) return;
    switch (event) {
      case "restore":
        s.from ??= 0;
        s.at ??= boundary(s.from);
        ready = false;
        s.on = true;
        break;
      case "ready":
        if (ready) return;
        ready = true;
        draw();
        return run();
      case "on":
        s.on = true;
        if (s.from == null) {
          s.from = fromStart ? 0 : value;
          s.at = boundary(s.from);
        }
        immediate = fromStart && end(transcript().at(-1) ?? {}) >= MIN;
        break;
      case "off":
        generation++;
        s.on = false;
        retryManual = immediate = false;
        retryAt = failures = 0;
        notice = "";
        break;
      case "tokens":
        if (s.on && ready && !busy && due(transcript())) return run();
        return;
      case "tick":
        if (retryAt && !busy && s.on) draw();
        return run();
      case "update":
        return run(true);
      case "save":
        return save();
      case "stop":
        generation++;
        stopped = true;
        s.on = false;
        draw();
        safe(() => storage.removeItem(flag))();
        if (value === "cut") save();
        else safe(() => storage.removeItem(key))();
        return;
      default:
        return;
    }
    safe(() => storage.setItem(flag, s.on ? "1" : "0"))();
    save();
    draw();
    if (event === "on") return run();
  });
  return send;
}
export function mount(options) {
  const $ = (id) => document.getElementById(id);
  let last = Date.now(),
    away = document.hidden ? last : null,
    highlights = new Map(),
    current,
    shown;
  const abort = new AbortController();
  const listen = (target, type, fn) =>
    target.addEventListener(type, safe(fn), { signal: abort.signal });
  const narrow = matchMedia("(width < 560px), (height < 560px)");
  listen(narrow, "change", () => mode(!!current?.on));
  const mode = (on, text = false) => {
    text = text && narrow.matches;
    $("record").classList.toggle("summarizing", on);
    $("brief").hidden = !on || text;
    $("backBrief").hidden = !on || !text;
    $("record").classList.toggle("reading", on && text);
  };
  function jump(moc) {
    mode(true, true);
    const rows = [...$("feed").querySelectorAll(".row")];
    const target = rows
      .reverse()
      .find((row) => Number(row.dataset.ms) < (seconds(moc) + 1) * 1000);
    if (target) {
      target.scrollIntoView({ block: "center" });
      target.classList.add("source");
      setTimeout(
        safe(() => target.classList.remove("source")),
        4000,
      );
    }
  }

  function row(r, label, heading = false) {
    const b = document.createElement("button");
    const time = document.createElement("time");
    time.textContent = stamp(seconds(r.moc) * 1000);
    const text = document.createElement("span");
    if (label) {
      const tag = document.createElement("strong");
      tag.textContent = label + " ";
      text.append(tag);
    }
    text.append(heading ? r.tieu_de : r.noi_dung);
    b.append(time, text);
    if (heading) b.classList.add("heading");
    b.dataset.key = JSON.stringify([r.moc, label, text.textContent]);
    b.onclick = safe(() => jump(r.moc));
    return b;
  }
  const list = $("history");
  function render(state) {
    const top = $("brief").scrollTop;
    const buttons = [...list.querySelectorAll("button")];
    const edge = $("brief").getBoundingClientRect().top;
    const anchor =
      top > 0 && buttons.find((b) => b.getBoundingClientRect().bottom > edge);
    const before = anchor && anchor.getBoundingClientRect().top;
    const old = new Set(buttons.map((b) => b.dataset.key));
    const nodes = [];
    if (SHOW_NOW && state.dang_ban) {
      const p = document.createElement("p");
      p.textContent = "Đang bàn · " + state.dang_ban;
      nodes.push(p);
    }
    for (const topic of state.y
      .slice()
      .sort((a, b) => seconds(a.moc) - seconds(b.moc))) {
      const section = document.createElement("div");
      section.className = "topic";
      section.append(row(topic, "", true));
      for (const [rows, label] of [
        [topic.dien_bien, ""],
        [topic.da_chot, "Đã chốt"],
        [topic.viec, "Việc"],
      ])
        for (const r of rows) section.append(row(r, label));
      nodes.push(section);
    }
    list.replaceChildren(...nodes);
    for (const b of list.querySelectorAll("button")) {
      if (
        !old.has(b.dataset.key) &&
        (away != null || Date.now() - last > 180000)
      )
        highlights.set(b.dataset.key, Infinity);
    }
    mark();
    $("brief").scrollTop = top;
    if (anchor) {
      const match = [...list.querySelectorAll("button")].find(
        (b) => b.dataset.key === anchor.dataset.key,
      );
      if (match)
        $("brief").scrollTop += match.getBoundingClientRect().top - before;
    }
  }
  function mark() {
    for (const b of list.querySelectorAll("button")) {
      const active = highlights.has(b.dataset.key);
      if (active === b.classList.contains("away")) continue;
      b.classList.toggle("away", active);
      if (active) {
        const tag = document.createElement("small");
        tag.textContent = "Lúc anh vắng";
        b.lastChild.append(" ", tag);
      } else b.querySelector("small")?.remove();
    }
  }
  function paint(s, busy, retryAt, notice) {
    if (current?.on !== s.on) mode(s.on);
    current = { on: s.on };
    if (!s.on) return;
    const next = s.at / MIN + 15;
    $("updateBrief").disabled = busy;
    $("progress").textContent = busy
      ? "Đang tổng hợp…"
      : retryAt
        ? "Chưa tổng hợp được, thử lại sau " +
          Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) +
          " giây"
        : notice ||
          (s.shown
            ? "Tổng hợp đến " +
              stamp(s.shown.ms) +
              " · tự cập nhật ở phút " +
              next
            : "Tự tổng hợp ở phút " + next + ", hoặc bấm Cập nhật");
    if (shown !== s.shown) {
      shown = s.shown;
      if (shown) render(shown.state);
    }
  }
  const storage = safe(() => localStorage)();
  const send = controller({ ...options, storage, paint });
  function touch() {
    if (document.hidden) return;
    const now = Date.now();
    for (const [key, until] of highlights)
      if (until === Infinity) highlights.set(key, now + 120000);
    last = now;
    away = null;
  }
  listen(document, "pointerdown", touch);
  listen(document, "keydown", touch);
  listen(document, "visibilitychange", () => {
    if (document.hidden) {
      away = Date.now();
      send("save");
    } else touch();
  });
  listen(window, "pagehide", () => send("save"));
  listen($("updateBrief"), "click", () => send("update"));
  listen($("viewText"), "click", () => mode(true, true));
  listen($("backBrief"), "click", () => mode(true));
  const timer = setInterval(
    safe(() => {
      send("tick");
      const size = highlights.size;
      for (const [key, until] of highlights)
        if (until <= Date.now()) highlights.delete(key);
      if (size !== highlights.size) mark();
    }),
    1000,
  );
  return safe((event, value) => {
    if (event === "stop") {
      clearInterval(timer);
      abort.abort();
      list.replaceChildren();
      $("progress").replaceChildren();
    }
    return send(event, value);
  });
}
