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
function checked(s) {
  if (
    typeof s?.dang_ban !== "string" ||
    ![s.dien_bien, s.diem_chinh].every(
      (rows) =>
        Array.isArray(rows) &&
        rows.every(
          (r) =>
            typeof r?.noi_dung === "string" &&
            typeof r.moc === "string" &&
            /^\[?(?:\d+:)?\d+:[0-5]\d\]?$/.test(r.moc),
        ),
    )
  )
    throw Error();
  return {
    dang_ban: s.dang_ban,
    dien_bien: s.dien_bien,
    diem_chinh: s.diem_chinh.slice(0, 5),
  };
}

function format(row) {
  return (
    "[" +
    stamp(row.start) +
    "] Speaker " +
    row.speaker +
    ": " +
    row.text.trim().replace(/[\r\n]+/g, " ")
  );
}

function append(rows, t, frozen = 0, boundary) {
  const speaker = String(t.speaker ?? rows.at(-1)?.speaker ?? 1);
  for (let i = 0; i < t.text.length; i += 18000) {
    const text = t.text.slice(i, i + 18000);
    const tail = rows.at(-1);
    if (
      rows.length > frozen &&
      tail !== boundary &&
      tail?.speaker === speaker &&
      tail.text.length + text.length < 19000
    )
      tail.text += text;
    else rows.push({ speaker, start: t.start_ms ?? 0, text });
  }
}

// Only materialize the transcript on a manual review, including native replay.
export function snapshot(finals) {
  const rows = [];
  for (const t of finals) append(rows, t);
  const parts = [];
  for (const row of rows) {
    if (!row.text.trim()) continue;
    const line = format(row);
    if (!parts.length || parts.at(-1).length + line.length + 1 > 120000)
      parts.push(line);
    else parts[parts.length - 1] += "\n" + line;
  }
  const last = finals.at(-1);
  return { parts, until: stamp(last?.end_ms ?? last?.start_ms ?? 0) };
}

function fake({ state, segment }) {
  const rows = segment.split("\n").map((line) => ({
    moc: line.split("]")[0].slice(1),
    noi_dung: line.split(": ").slice(1).join(": "),
  }));
  const history = state.dien_bien.concat(rows);
  return {
    state: {
      dang_ban: rows.at(-1).noi_dung,
      dien_bien: history,
      diem_chinh: history.slice(-5),
    },
  };
}

export function controller({
  id,
  call,
  title,
  mock,
  storage,
  transcript,
  paint,
  now = Date.now,
}) {
  const key = "haiku:" + id,
    flag = "haiku:on:" + id;
  let s = {
    state: { dang_ban: "", dien_bien: [], diem_chinh: [] },
    gaps: [],
    pending: [],
    context: "",
    from: 0,
    epoch: 0,
    seen: 0,
    added: [],
  };
  safe(() => {
    const old = JSON.parse(storage.getItem(key));
    if (old) {
      checked(old.state);
      s = old;
    }
  })();
  let frozen = 0;
  let stopped = false,
    running = false,
    again = false,
    retry = 0,
    timer,
    skip = 0;
  let review,
    notice = "",
    finishUpdate;
  const draw = safe(() => paint(s, running, retry, review?.label, notice));
  const save = safe(() => storage.setItem(key, JSON.stringify(s)));
  const persist = () => {
    if (!timer)
      timer = setTimeout(() => {
        timer = null;
        save();
      }, 300);
  };
  // Each opt-in starts a new time range. A late response may update the
  // displayed history but must never advance the new range’s cursor.
  function reset() {
    finishUpdate?.();
    finishUpdate = null;
    review = null;
    notice = "";
    frozen = 0;
    s.pending = [];
    s.context = "";
    s.seen = skip = 0;
    s.due = 0;
    s.updated = 0;
    retry = 0;
    again = false;
    s.epoch++;
  }
  async function reviewAll() {
    if (!s.on || review) return;
    const job = { label: "Đang rà lại…", boundary: s.pending.at(-1) };
    review = job;
    notice = "";
    draw();
    try {
      const { parts, until } = transcript();
      if (!parts.length) return;
      const name = title();
      if (running)
        await new Promise((resolve) => {
          finishUpdate = resolve;
        });
      let previous = null;
      for (const [i, part] of parts.entries()) {
        if (review !== job) return;
        if (parts.length > 1) {
          job.label = "Đang rà lại " + (i + 1) + "/" + parts.length + "…";
          draw();
        }
        let result;
        if (mock) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          if (review !== job) return;
          result = fake({
            state: previous ?? { dien_bien: [] },
            segment: part,
          });
        } else
          result = await call("summarize", {
            review: true,
            title: name,
            previous,
            transcript: part,
          });
        if (review !== job) return;
        previous = checked(result.state);
      }
      const updated = now();
      // A concurrent normal update may already have consumed this boundary.
      s.pending.splice(0, s.pending.indexOf(job.boundary) + 1);
      Object.assign(s, {
        state: previous,
        gaps: [],
        added: previous.dien_bien.map(() => null),
        context: parts.at(-1).slice(-600),
        updated,
        due: updated + 120000,
      });
      retry = 0;
      notice = "Đã rà lại đến " + until;
    } catch {
      if (review === job) notice = "Chưa rà lại được, bảng cũ vẫn giữ";
    } finally {
      if (review === job) {
        review = null;
        save();
        draw();
      }
    }
  }
  async function send() {
    if (review) return;
    if (stopped || !s.on || !s.pending.length) return;
    if (running) {
      again = true;
      return;
    }
    notice = "";
    running = true;
    draw();
    const epoch = s.epoch;
    try {
      let segment = "",
        count = 0;
      for (const row of s.pending) {
        const line = format(row);
        if (segment.length + line.length + 1 > 20000) break;
        segment += (segment ? "\n" : "") + line;
        count++;
      }
      if (!count) throw Error();
      // Keep the submitted prefix immutable until the response is validated.
      frozen = count;
      const backlog = count < s.pending.length;
      const body = {
        title: title(),
        state: s.state,
        context: s.context,
        segment,
      };
      const result = mock ? fake(body) : await call("summarize", body);
      if (stopped) return;
      const state = checked(result.state);
      while (s.added.length < state.dien_bien.length) s.added.push(now());
      s.state = state;
      if (epoch === s.epoch) {
        s.pending.splice(0, count);
        s.context = (s.context + "\n" + segment).slice(-600);
        s.updated = now();
        s.due = now() + (mock ? 10000 : 120000);
        retry = 0;
        if (backlog) again = true;
      }
    } catch {
      if (epoch === s.epoch) {
        s.due = now() + Math.min(300000, 30000 * 2 ** retry++);
        again = false;
      }
    } finally {
      frozen = 0;
      running = false;
      finishUpdate?.();
      finishUpdate = null;
      if (!stopped) {
        save();
        draw();
        if (again) {
          again = false;
          queueMicrotask(() => send());
        }
      }
    }
  }
  return safe((event, value) => {
    if (stopped) return;
    switch (event) {
      // Native reads the entire final-token stream again after reattachment.
      case "restore":
        skip = s.seen;
        break;
      case "on":
        reset();
        if (s.off != null) s.gaps.push({ start: s.off, end: value });
        delete s.off;
        s.from = value;
        s.on = true;
        break;
      case "off":
        reset();
        s.off = value;
        s.on = false;
        break;
      case "tokens":
        if (!s.on) return;
        const before = s.seen;
        for (const t of value) {
          if (
            !t.is_final ||
            t.reconnect ||
            !(t.start_ms >= s.from) ||
            !t.text ||
            ["<fin>", "<end>"].includes(t.text)
          )
            continue;
          if (skip) {
            skip--;
            continue;
          }
          s.seen++;
          if (!s.due) s.due = now() + (mock ? 10000 : 60000);
          append(s.pending, t, frozen, review?.boundary);
        }
        if (before !== s.seen) persist();
        return;
      case "save":
        save();
        return;
      case "tick":
        if (!running && s.due && now() >= s.due) return send();
        return;
      case "review":
        return reviewAll();
      case "update":
        return send();
      case "stop":
        review = null;
        finishUpdate?.();
        stopped = true;
        clearTimeout(timer);
        s.on = false;
        draw();
        safe(() => storage.removeItem(flag))();
        if (value === "cut") save();
        else safe(() => storage.removeItem(key))();
        return;
    }
    safe(() => storage.setItem(flag, s.on ? "1" : "0"))();
    save();
    draw();
  });
}

export function mount(options) {
  const $ = (id) => document.getElementById(id);
  let last = Date.now(),
    away = document.hidden ? last : null,
    highlights = new Map(),
    status,
    updated;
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
  function row(r, added) {
    const b = document.createElement("button");
    const time = document.createElement("time");
    time.textContent = stamp(seconds(r.moc) * 1000);
    b.append(time, r.noi_dung);
    b.onclick = safe(() => jump(r.moc));
    if (highlights.get(added) > Date.now()) {
      b.className = "away";
      const label = document.createElement("small");
      label.textContent = "Lúc anh vắng";
      b.prepend(label);
    }
    return b;
  }
  const message = () => {
    $("progress").textContent =
      status ||
      "Cập nhật " + Math.floor((Date.now() - updated) / 1000) + " giây trước";
  };
  let current, previous, shown;
  const reviewButton = $("reviewBrief");
  let reviewing = false;
  function paint(s, running, error, label, notice) {
    reviewing = !!label;
    current = s;
    if (previous !== s.on) mode(s.on);
    previous = s.on;
    if (!s.on) return;
    reviewButton.disabled = !!label || !options.available();
    reviewButton.textContent = label || "Rà lại";
    status =
      notice ||
      (running
        ? "Đang tóm tắt…"
        : error
          ? "Chưa tóm tắt được, máy vẫn đang ghi"
          : !s.updated
            ? "Bắt đầu tóm tắt từ " +
              stamp(s.from) +
              ", có kết quả sau khoảng " +
              (options.mock ? "10 giây" : "1 phút")
            : "");
    updated = s.updated;
    message();
    $("updateBrief").disabled = running || !!label;
    if (shown === s.state && running) return;
    shown = s.state;
    $("topic").textContent = s.state.dang_ban || "…";
    $("points").replaceChildren(...s.state.diem_chinh.map((r) => row(r)));
    history(s);
  }
  function history(s) {
    const items = s.state.dien_bien.map((r, i) => ({
      time: seconds(r.moc) * 1000,
      node: row(r, s.added[i]),
    }));
    for (const gap of s.gaps) {
      const node = document.createElement("small");
      node.textContent =
        "Không tóm tắt từ " + stamp(gap.start) + " đến " + stamp(gap.end);
      items.push({ time: gap.start, node });
    }
    $("history").replaceChildren(
      ...items
        .reverse()
        .sort((a, b) => b.time - a.time)
        .map((x) => x.node),
    );
  }
  const send = controller({ ...options, storage: localStorage, paint });
  function touch() {
    if (document.hidden) return;
    const now = Date.now();
    if (current && (away != null || now - last > 180000)) {
      for (const time of current.added)
        if (time >= (away ?? last)) highlights.set(time, now + 120000);
      // Let the current tap reach its target before replacing rows.
      setTimeout(
        safe(() => {
          if (current?.on && !abort.signal.aborted) history(current);
        }),
        0,
      );
    }
    last = now;
    away = null;
  }
  listen(document, "pointerdown", touch);
  listen(document, "keydown", touch);
  listen(document, "visibilitychange", () => {
    if (document.hidden) {
      away = Date.now() - last > 180000 ? last : Date.now();
      send("save");
    } else {
      touch();
      send("update");
    }
  });
  listen(window, "pagehide", () => send("save"));
  listen(reviewButton, "click", () => send("review"));
  listen($("updateBrief"), "click", () => send("update"));
  listen($("viewText"), "click", () => mode(true, true));
  listen($("backBrief"), "click", () => mode(true));
  const timer = setInterval(
    safe(() => {
      send("tick");
      if (current?.on) message();
      const previousSize = highlights.size;
      for (const [time, end] of highlights)
        if (end <= Date.now()) highlights.delete(time);
      if (current?.on && highlights.size !== previousSize) history(current);
    }),
    1000,
  );
  return safe((event, value) => {
    if (event === "stop") {
      clearInterval(timer);
      abort.abort();
      safe(() => {
        for (const id of ["history", "points", "topic", "progress"])
          $(id).replaceChildren();
      })();
    }
    if (
      event === "tokens" &&
      current?.on &&
      reviewButton.disabled &&
      !reviewing &&
      options.available()
    )
      reviewButton.disabled = false;
    return send(event, value);
  });
}
