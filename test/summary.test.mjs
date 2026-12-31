import { test } from "node:test";
import assert from "node:assert/strict";
import { controller } from "../web/summary.mjs";

const min = 60000;
const token = (minute, text, speaker = 1) => ({
  start_ms: minute * min,
  end_ms: minute * min,
  text,
  speaker,
  is_final: true,
});
const reply = (i) => ({ s: { dang_ban: String(i), y: [] } });
function setup({ fromStart = true, map = new Map(), respond = reply } = {}) {
  const finals = [],
    calls = [];
  let ms = 0,
    view;
  const send = controller({
    id: "demo",
    storage: {
      getItem: (k) => map.get(k),
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    },
    transcript: () => finals,
    clock: () => ms,
    now: () => ms,
    fromStart,
    title: () => "demo",
    paint: (s) => (view = s),
    call: async (action, body) => {
      assert.equal(action, "summarize");
      calls.push(body);
      return respond(calls.length);
    },
  });
  return {
    send,
    finals,
    calls,
    map,
    view: () => view,
    at: (minute, event = "tick") => {
      ms = minute * min;
      return send(event, ms);
    },
  };
}
test("fixed recording boundaries, manual 22 never changes the 15 minute baseline", async () => {
  const { at, finals, calls, view } = setup();
  await at(0, "on");
  finals.push(
    token(2, " A."),
    token(13.99, " B"),
    token(14, " C"),
    token(15, " D!"),
  );
  await at(15);
  await at(15.24);
  assert.equal(calls.length, 0);
  await at(15.25);
  assert.equal(calls[0].previous, null);
  assert.equal(calls[0].overlap, "");
  finals.push(token(22, " E?"));
  await at(22, "update");
  assert.equal(calls[1].overlap, "[14:00] Speaker 1: C D!");
  assert.equal(view().block.state.dang_ban, "1");
  assert.equal(view().shown.state.dang_ban, "2");
  await at(22, "update");
  assert.equal(calls.length, 2);
  finals.push(token(29, " F."), token(30.01, " G"));
  await at(30.01);
  assert.equal(calls[2].transcript, "[22:00] Speaker 1: E? F.");
  assert.deepEqual(calls[2].previous, reply(1).s);
  assert.equal(view().shown, view().block);
});
test("sentence carry, decimals across tokens, no duplication or loss", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  finals.push(
    token(14, "A. B 5"),
    token(14.1, "."),
    token(14.2, "5 1.200"),
    token(15.1, " C?"),
    token(29, " D… E"),
    token(30.1, " F!"),
  );
  await at(15.1);
  assert.equal(calls[0].transcript, "[14:00] Speaker 1: A.");
  await at(30.1);
  await at(45.25);
  assert.equal(calls[1].transcript, "[14:00] Speaker 1: B 5.5 1.200 C? D…");
  assert.equal(
    calls.map((c) => c.transcript.split(": ")[1]).join(" "),
    finals.map((t) => t.text).join(""),
  );
});
test("no recent punctuation prefers speaker change then last token", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  finals.push(
    token(12, "A."),
    token(14, " B"),
    token(14.5, "C", 2),
    token(15.1, "D", 2),
  );
  await at(15.1);
  assert.match(calls[0].transcript, /A. B$/);
  await at(30.25);
  assert.match(calls[1].transcript, /CD$/);
});
test("missed blocks coalesce and wait for the latest final", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  finals.push(
    token(9, "A."),
    token(31, " B."),
    token(44, " C."),
    token(45.1, " D."),
  );
  await at(45.1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].transcript, /A. B. C.$/);
});
test("oversize backlog chains block results and caps overlap", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  for (const i of [15, 30, 45]) finals.push(token(i, "a".repeat(58000) + "."));
  await at(45.25);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].overlap.length, 6000);
  assert.deepEqual(calls[1].previous, reply(1).s);
  assert.equal(
    calls.map((c) => c.transcript.split(": ")[1]).join(""),
    finals.map((t) => t.text).join(""),
  );
});
test("errors retain shown, retry at 30, 60, 120, 240 and 300 seconds", async () => {
  const { at, finals, calls, view } = setup({
    respond: (i) => (i === 1 || i === 7 ? reply(i) : null),
  });
  await at(0, "on");
  finals.push(token(1, "A."));
  await at(1, "update");
  finals.push(token(14, " B."));
  let t = 15.25;
  await at(t);
  for (const wait of [0.5, 1, 2, 4, 5]) {
    const count = calls.length;
    assert.equal(view().shown.state.dang_ban, "1");
    t += wait;
    await at(t - 0.01);
    assert.equal(calls.length, count);
    await at(t);
  }
  assert.equal(view().shown.state.dang_ban, "7");
});
for (const off of [false, true])
  test("busy request and pending boundary, off=" + off, async () => {
    let release;
    const { at, finals, calls, view } = setup({
      respond: (i) =>
        i === 1 ? new Promise((resolve) => (release = resolve)) : reply(i),
    });
    await at(0, "on");
    finals.push(token(14, "A."));
    const job = at(14, "update");
    await at(14, "update");
    finals.push(token(15, "B."), token(15.1, " C."));
    await at(15.1);
    if (off) await at(15.2, "off");
    assert.equal(calls.length, 1);
    release(reply(1));
    await job;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.length, off ? 1 : 2);
    if (off) assert.equal(view().shown, null);
    else assert.equal(view().block.state.dang_ban, "2");
  });
for (const fromStart of [true, false])
  test("mid-meeting opt-in " + fromStart, async () => {
    const { at, finals, calls } = setup({ fromStart });
    finals.push(token(1, "A."), token(6, " B."));
    await at(7, "on");
    assert.equal(calls.length, +fromStart);
    finals.push(token(14, " C."), token(16, "D."));
    await at(16);
    assert.equal(
      calls.at(-1).transcript,
      fromStart ? "[1:00] Speaker 1: A. B. C." : "[14:00] Speaker 1: C.",
    );
    await at(16, "off");
    await at(16, "on");
    finals.push(token(29, " E."));
    await at(31);
    assert.equal(calls.at(-1).transcript, "[16:00] Speaker 1: D. E.");
  });
test("native reload waits through partial replay, preserves automatic and manual cuts", async () => {
  const a = setup();
  await a.at(0, "on");
  a.finals.push(token(14, "A. B"), token(16, " C."), token(22, " D."));
  await a.at(16);
  await a.at(22, "update");
  const b = setup({ map: a.map });
  b.send("restore");
  b.finals.push(a.finals[0]);
  await b.at(31);
  assert.equal(b.calls.length, 0);
  b.finals.push(...a.finals.slice(1));
  await b.at(22, "ready");
  await b.at(22, "update");
  assert.equal(b.calls.length, 0);
  await b.at(31);
  assert.equal(b.calls[0].transcript, "[14:00] Speaker 1: B C. D.");
  assert.deepEqual(b.calls[0].previous, reply(1).s);
  b.send("stop", "cut");
  assert(b.map.has("haiku2:demo"));
  assert(!b.map.has("haiku2:on:demo"));
});

test("failed manual update retries without creating a block, off invalidates a late reply", async () => {
  let finish;
  const { at, finals, calls, view } = setup({
    respond: (i) => {
      if (i === 1) throw Error();
      if (i === 3) return new Promise((resolve) => (finish = resolve));
      return reply(i);
    },
  });
  await at(0, "on");
  finals.push(token(2, "A."));
  await at(2, "update");
  await at(2.49);
  assert.equal(calls.length, 1);
  await at(2.5);
  assert.equal(view().shown.state.dang_ban, "2");
  assert.equal(view().block.state, null);
  finals.push(token(14, " B."));
  const job = at(15.25);
  await at(16, "off");
  finish(reply(3));
  await job;
  assert.equal(view().shown.state.dang_ban, "2");
  assert.equal(view().block.state, null);
  await at(16, "on");
  assert.equal(calls[3].previous, null);
  assert.equal(view().block.state.dang_ban, "4");
});
test("manual update uses only the last complete sentence and never repeats it", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  finals.push(token(0.9, "Mở cửa! Đang"));
  await at(0.9, "update");
  assert.equal(calls[0].transcript, "[0:54] Speaker 1: Mở cửa!");
  finals.push(token(1, " đọc"));
  await at(1, "update");
  assert.equal(calls.length, 1);
  finals.push(token(1.2, " sách?"));
  await at(1.2, "update");
  assert.equal(calls[1].transcript, "[0:54] Speaker 1: Mở cửa! Đang đọc sách?");
});
test("overlap is based on the chosen sentence end and contains only preceding text", async () => {
  const { at, finals, calls } = setup();
  await at(0, "on");
  finals.push(
    token(13.4, "A."),
    token(13.5, "B."),
    token(14.5, "C. D"),
    token(16, " E."),
  );
  await at(16);
  await at(30.25);
  assert.equal(calls[1].overlap, "[13:30] Speaker 1: B.C.");
  assert.equal(calls[1].transcript, "[14:30] Speaker 1: D E.");
});
test("on does not send under a minute, page save and 2 minute tick do not trigger", async () => {
  const { at, finals, calls } = setup();
  finals.push(token(0.8, "A."));
  await at(0.8, "on");
  finals.push(token(2, " B."));
  await at(2, "save");
  await at(2);
  assert.equal(calls.length, 0);
});
