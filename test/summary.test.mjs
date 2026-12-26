import test from "node:test";
import assert from "node:assert/strict";
import { controller, snapshot } from "../web/summary.mjs";

const token = (start_ms, text = "abc") => ({
  is_final: true,
  start_ms,
  text,
  speaker: 2,
});
const result = {
  state: {
    dang_ban: "abc",
    dien_bien: [{ moc: "0:01", noi_dung: "abc" }],
    diem_chinh: [],
  },
};
function setup(call = async () => result, finals = []) {
  const map = new Map(),
    calls = [];
  let time = 0,
    view;
  const open = () =>
    controller({
      id: "test",
      transcript: () => snapshot(finals),
      storage: {
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
        getItem: (k) => map.get(k),
      },
      title: () => "",
      now: () => time,
      paint: (s) => {
        view = s;
      },
      call: (action, body) => {
        assert.equal(action, "summarize");
        calls.push(body);
        return call(body);
      },
    });
  return {
    open,
    send: open(),
    calls,
    map,
    view: () => view,
    at: (t) => (time = t),
  };
}

test("only finals after opt-in, discard unsent speech and insert a local gap", async () => {
  const { send, view, calls, at } = setup();
  send("on", 1000);
  send("tokens", [
    token(999, "old"),
    token(1000),
    { ...token(2000, "partial"), is_final: false },
  ]);
  at(59999);
  await send("tick");
  assert.equal(calls.length, 0);
  at(60000);
  await send("tick");
  assert.equal(calls[0].segment, "[0:01] Speaker 2: abc");
  send("tokens", [token(61000, "drop")]);
  send("off", 62000);
  send("tokens", [token(64000, "off")]);
  at(300000);
  await send("tick");
  await send("update");
  assert.equal(calls.length, 1);
  send("on", 90000);
  send("tokens", [token(88000, "late"), token(91000, "new")]);
  await send("update");
  assert.deepEqual(view().gaps, [{ start: 62000, end: 90000 }]);
  assert.equal(calls[1].segment, "[1:31] Speaker 2: new");
  assert.equal(calls[1].context, "");
  assert.deepEqual(calls[1].state, result.state);
  send("stop");
});
test("one request, accept late success without consuming the new epoch", async () => {
  let finish;
  const { send, calls, view } = setup(
    () => new Promise((resolve) => (finish = resolve)),
  );
  send("on", 0);
  send("tokens", [token(0)]);
  const first = send("update");
  await send("update");
  send("off", 1000);
  send("on", 2000);
  send("tokens", [token(3000, "new"), token(3100, " words")]);
  assert.deepEqual(
    view().pending.map((row) => row.text),
    ["new words"],
  );
  assert.equal(calls.length, 1);
  finish(result);
  await first;
  assert.equal(view().state.dang_ban, "abc");
  assert.equal(view().pending.length, 1);
  send("stop");
});
test("network and schema failures retain text with increasing backoff", async () => {
  let n = 0;
  const { send, calls, at } = setup(() => {
    if (!n++) throw Error();
    return n === 2 ? { state: {} } : result;
  });
  send("on", 0);
  send("tokens", [token(0)]);
  await send("update");
  for (const t of [29999, 30000, 89999, 90000]) {
    at(t);
    await send("tick");
  }
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], calls[2]);
  send("tokens", [token(93000)]);
  at(209999);
  await send("tick");
  assert.equal(calls.length, 3);
  at(210000);
  await send("tick");
  assert.match(calls[3].context, /abc/);
  send("stop");
});
test("restored session skips replay while preserving pending text, state and switch", async () => {
  const { open, send, map, calls } = setup();
  send("on", 500);
  send("tokens", [token(1000)]);
  await send("update");
  send("tokens", [token(2000, "next")]);
  send("save");
  assert.equal(map.get("haiku:on:test"), "1");
  const restored = open();
  restored("restore");
  restored("tokens", [
    token(0),
    token(1000),
    token(2000, "next"),
    token(3000, "!"),
  ]);
  await restored("update");
  assert.equal(calls[1].segment, "[0:02] Speaker 2: next!");
  assert.equal(calls[1].state.dang_ban, "abc");
  send("stop");
  restored("stop");
});
test("drain large backlog with bounded context and no overlap", async () => {
  const { send, calls } = setup();
  send("on", 0);
  send("tokens", [token(0, "x".repeat(41000))]);
  await send("update");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.ok(
    calls.every((c) => c.segment.length <= 20000 && c.context.length <= 600),
  );
  assert.equal(
    calls.map((c) => c.segment.split(": ")[1]).join("").length,
    41000,
  );
  send("stop");
});

const longSpeech = () => [
  token(0, "first"),
  token(1000, "x".repeat(124000)),
  token(2000, "last"),
];

test("manual review covers before opt-in and gaps, chains parts and keeps later speech once", async () => {
  const finals = longSpeech();
  const gate = Promise.withResolvers();
  const { send, view, calls, at } = setup(
    () => (calls.length === 1 ? gate.promise : result),
    finals,
  );
  send("on", 500);
  send("off", 900);
  send("on", 1500);
  send("tokens", finals);
  const done = send("review");
  const later = token(3000, "later");
  finals.push(later);
  send("tokens", [later]);
  at(150000);
  await send("tick");
  await send("update");
  assert.equal(calls.length, 1);
  assert.equal(view().gaps.length, 1);
  assert.equal(calls[0].previous, null);
  gate.resolve(result);
  await done;
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].previous, result.state);
  assert(calls.every((c) => c.review && c.transcript.length <= 120000));
  const all = calls.map((c) => c.transcript).join("\n");
  assert(all.startsWith("[0:00] Speaker 2: first"));
  assert.equal(all.match(/x/g).length, 124000);
  assert(all.endsWith("last"));
  assert.equal(view().context, all.slice(-600));
  assert.deepEqual(view().gaps, []);
  assert.deepEqual(view().added, [null]);
  at(269999);
  await send("tick");
  assert.equal(calls.length, 2);
  at(270000);
  await send("tick");
  await send("update");
  assert.equal(calls.length, 3);
  assert.equal(calls[2].segment, "[0:03] Speaker 2: later");
});

test("second part failure preserves board and pending", async () => {
  const finals = longSpeech();
  const { send, calls, view } = setup(async () => {
    if (calls.length === 2) throw Error();
    return result;
  }, finals);
  send("on", 0);
  send("tokens", finals);
  const before = structuredClone(view());
  await send("review");
  assert.equal(calls.length, 2);
  assert.deepEqual(view(), before);
  await send("review");
  assert.deepEqual(view().state, result.state);
});

for (const event of ["off", "stop"])
  test(event + " cancels remaining parts", async () => {
    const { send, calls, view } = setup(undefined, longSpeech());
    send("on", 0);
    const done = send("review");
    send(event);
    if (event === "off") send("on", 100);
    await done;
    assert.equal(calls.length, 1);
    assert.equal(view().state.dang_ban, "");
  });

test("review waits for update and keeps same speaker after click", async () => {
  const gate = Promise.withResolvers();
  const finals = [token(0)];
  const { send, calls } = setup(() => gate.promise, finals);
  send("on", 0);
  send("tokens", finals);
  const update = send("update");
  const done = send("review");
  send("tokens", [token(2000, "new")]);
  assert.equal(calls.length, 1);
  gate.resolve(result);
  await Promise.all([update, done]);
  assert(calls[1].review);
  await send("update");
  assert.equal(calls[2].segment, "[0:02] Speaker 2: new");
});

test("Android replay reviews already consumed finals from zero", async () => {
  const finals = [token(0, "old"), token(2000, "new")];
  const { send, open, calls } = setup(undefined, finals);
  send("on", 1000);
  send("tokens", finals);
  await send("update");
  const restored = open();
  restored("restore");
  restored("tokens", finals);
  await restored("review");
  await restored("update");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].transcript, "[0:00] Speaker 2: oldnew");
});
