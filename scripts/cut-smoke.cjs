const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");
let ramp;
const server = require("node:http").createServer((req, res) => {
  const file =
    new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
  if (!/^[\w.-]+$/.test(file) || !fs.existsSync("web/" + file)) {
    res.writeHead(404);
    return res.end();
  }
  res.setHeader(
    "Content-Type",
    file.endsWith("js")
      ? "text/javascript"
      : file.endsWith("css")
        ? "text/css"
        : "text/html",
  );
  res.setHeader("Cache-Control", "no-store");
  if (file === "pcm.js" && ramp) return res.end(ramp);
  res.end(fs.readFileSync("web/" + file));
});
async function main() {
  const browser = await chromium.launch({
    channel: "chrome",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on(
      "pageerror",
      (e) => errors.push(e.message) && console.error(e.message),
    );
    const url = "http://127.0.0.1:" + server.address().port + "/";
    await page.route("**/*", (route) =>
      route.request().url().startsWith(url) ? route.continue() : route.abort(),
    );
    await page.route("**/api.mjs", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `
export const upload=()=>{},simulate=()=>{};export const settings={backend:true,code:true};
export async function call(action){
if(action==="getTempKey"){
if(window.failKey)throw Error("key");
const number=++window.keys;
if(window.slowKey)await new Promise(resolve=>setTimeout(resolve,900));
if(window.offline)throw new TypeError("offline");
return {apiKey:"fake-"+number};
}
return {sessions:[],balanceUsd:2,hoursLeft:9,checkedAt:new Date().toISOString()};
}
export async function sync(s){window.uploads.push(s.id)}
`,
      }),
    );
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        if (this.name === "sessions" && window.failFinal && !value.recording)
          throw Error("quota");
        if (
          this.name === "sessions" &&
          window.saveDelay &&
          value.recording &&
          value.durationMs === 0
        ) {
          // Delay acknowledgement of the new session without blocking PCM.
          const delay = window.saveDelay;
          this.transaction.addEventListener("complete", (event) => {
            event.stopImmediatePropagation();
            setTimeout(event.target.oncomplete, delay);
          }, true);
        }
        if (
          window.failStorage &&
          this.name === "sessions" &&
          value.recording &&
          value.durationMs === 0
        )
          throw Error("quota");
        return put.call(this, value, ...args);
      };
      window.keys = 0;
      window.uploads = [];
      window.sockets = [];
      window.times = [];
      window.messages = [];
      window.gahAudioVersion = 1;
      window.gahCanSwitch = true;
      window.chrome.webview = Object.assign(new EventTarget(), {
        postMessage: (m) => messages.push(m),
      });
      window.WebSocket = class {
        constructor(url, protocol) {
          this.key = protocol[1];
          this.frames = [];
          this.bufferedAmount = 0;
          this.n = sockets.push(this);
          setTimeout(() => {
            this.readyState = 1;
            this.onopen();
          }, 10);
        }
        send(data) {
          if (data instanceof ArrayBuffer)
            this.frames.push(...new Int16Array(data));
          if (data === "")
            setTimeout(
              () =>
                this.onmessage({
                  data: JSON.stringify({
                    finished: true,
                    tokens: [
                      { text: "late" + this.n, is_final: true, start_ms: 0 },
                    ],
                  }),
                }),
              window.delayEnd ? 8000 : 400,
            );
        }
        close() {
          this.readyState = 3;
          this.onclose?.();
        }
      };
      window.MediaRecorder = class extends MediaRecorder {
        start(...args) {
          if (window.failRecorder) throw Error("recorder");
          super.start(...args);
          this.t = { start: performance.now() };
          times.push(this.t);
        }
        stop() {
          this.t.end = performance.now();
          super.stop();
        }
      };
    });
    const click = (id) => page.click("#" + id);
    async function cut() {
      await click("cut");
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        "cancelCut",
      );
      await click("confirmCut");
      await page.waitForSelector("#cut:enabled");
    }
    async function stop() {
      await click("stop");
      await click("save");
      await page.waitForSelector("#start:enabled");
    }
    await page.goto(url);
    await click("start");
    await page.waitForTimeout(1350);
    await cut();
    assert.equal(
      await page.evaluate(() => messages.includes("gah:stop")),
      false,
    );
    await page.waitForTimeout(1300);
    assert.equal(await page.locator("#feed").innerText(), "");
    await page.waitForTimeout(220);
    await stop();
    const result = await page.evaluate(async () => {
      const { io, audio, chunks } = await import("./store.mjs");
      const rows = (await io("sessions", "getAll")).sort((a, b) =>
        a.startedAt.localeCompare(b.startedAt),
      );
      const ctx = new AudioContext();
      const lengths = [],
        tokens = [];
      for (const s of rows) {
        lengths.push(
          (await ctx.decodeAudioData(await (await audio(s)).arrayBuffer()))
            .duration * 1000,
        );
        tokens.push((await chunks("tokens", s.id)).flat().map((t) => t.text));
      }
      await ctx.close();
      return {
        lengths,
        tokens,
        keys: sockets.map((s) => s.key),
        overlap: times[0].end - times[1].start,
        wall: times[1].end - times[0].start,
        uploaded: uploads.length,
      };
    });
    console.log(result);
    assert.deepEqual(result.tokens, [["late1"], ["late2"]]);
    assert.equal(result.uploaded, 2);
    assert.equal(new Set(result.keys).size, 2);
    assert(result.overlap > 0 && result.overlap <= 500);
    assert(
      result.lengths.every((n) => n > 0) &&
        result.lengths[0] + result.lengths[1] >= result.wall,
    );
    // Replace only the worklet input with a known increasing sequence.
    ramp = fs.readFileSync("web/pcm.js", "utf8").replace(
      "const mono = inputs[0][0];",
      `
this.i??=0;
const mono=Float32Array.from({length:Math.min(128,64000-this.i)},()=> (this.i++-32000)/32768);
`,
    );
    for (const delay of [0, 1200, 2800]) {
      await page.reload();
      await click("start");
      await page.waitForFunction(() => sockets[0]?.frames.length > 0);
      await page.evaluate((ms) => (window.saveDelay = ms), delay);
      const cuts = delay ? 1 : 3;
      for (let i = 0; i < cuts; i++) {
        await page.waitForTimeout(120 + Math.random() * 230);
        await cut();
      }
      if (delay > 2500) {
        await page.waitForSelector("#warning [data-key=cut]");
        assert.equal(await page.evaluate(() => times[0].end), undefined);
      }
      await page.waitForFunction(
        () => sockets.reduce((n, s) => n + s.frames.length, 0) >= 62400,
      );
      await page.waitForTimeout(220);
      await stop();
      const frames = await page.evaluate(() => sockets.map((s) => s.frames));
      console.log("PCM", delay, frames.map((f) => f.length));
      assert.equal(frames.length, delay > 2500 ? 1 : cuts + 1);
      assert(frames.every((f) => f.length));
      const all = frames.flat();
      assert.equal(all.length, 64000);
      all.forEach((x, i) => assert.equal(x, i - 32000));
    }
    ramp = null;
    await page.reload();
    await click("start");
    await page.waitForFunction(() => sockets[0]?.frames.length > 0);
    for (const flag of ["failRecorder", "failKey", "failStorage"]) {
      const before = await page.evaluate((f) => {
        window[f] = true;
        return sockets[0].frames.length;
      }, flag);
      await cut();
      await page.waitForSelector("#warning:not(:empty)");
      await page.evaluate((f) => (window[f] = false), flag);
      await page.waitForFunction((n) => sockets[0].frames.length > n, before);
      assert.equal(await page.evaluate(() => times[0].end), undefined);
    }
    await page.evaluate(() => (window.slowKey = true));
    await cut();
    await page.evaluate(() => (window.slowKey = false));
    await cut();
    await page.waitForFunction(
      () => sockets.length === 3 && sockets.every((s) => s.frames.length),
    );
    await page.evaluate(() => {
      window.offline = true;
      sockets
        .find((s) => s.readyState === 1 && s.key === "fake-" + keys)
        .close();
    });
    await cut();
    await cut();
    await click("pause");
    await page.waitForSelector(".paused");
    await cut();
    assert(await page.locator(".paused").count());
    assert.equal(await page.innerText("#clock"), "00:00:00");
    assert.equal(
      await page.evaluate(() => messages.includes("gah:stop")),
      false,
    );
    await page.evaluate(() => (window.offline = false));
    await click("pause");
    await page.waitForFunction(
      () => sockets.length > 3 && sockets.at(-1).frames.length > 0,
    );
    await page.waitForTimeout(220);
    await stop();
    await page.waitForFunction(() => uploads.length === 6);
    // Interrupt both recordings while the old socket is still draining.
    await page.reload();
    await click("start");
    await page.waitForTimeout(600);
    await page.evaluate(() => (window.delayEnd = true));
    await cut();
    await page.waitForFunction(async () => {
      const { io, chunks } = await import("./store.mjs");
      const rows = (await io("sessions", "getAll")).filter((s) => s.recording);
      return (
        rows.length === 2 &&
        (await Promise.all(rows.map((s) => chunks("audio", s.id)))).every((c) =>
          c.some((b) => b.size > 0),
        )
      );
    });
    const prompts = [];
    page.on("dialog", async (d) => {
      if (d.type() === "confirm") prompts.push(d.message());
      await d.accept();
    });
    await page.reload();
    for (let i = 0; i < 2; i++) {
      await page.waitForSelector("#ask[open]");
      prompts.push(await page.innerText("#ask p"));
      await page.click("#ask button:last-child");
    }
    await page.waitForFunction(() => uploads.length === 2);
    assert.equal(prompts.length, 2);
    await page.goto(url + "?mock=1");
    await click("haiku");
    await click("start");
    await cut();
    assert(await page.isChecked("#haiku"));
    await page.waitForFunction(
      () =>
        Object.keys(localStorage).filter((k) => /^haiku2:[^:]+$/.test(k))
          .length === 2,
    );
    await page.waitForTimeout(220);
    await stop();
    await page.goto(url);
    await click("start");
    await page.evaluate(() => (window.failFinal = true));
    await cut();
    await page.click("[data-page=library]");
    const urgent = page.locator('#warning [data-priority="3"]');
    await urgent.waitFor();
    await page.click("[data-page=settings]");
    assert(await urgent.isVisible());
    await page.click("[data-page=record]");
    await page.evaluate(() => (window.failRecorder = true));
    await cut();
    const minor = page.locator("#warning [data-key=cut]");
    assert(await minor.isVisible());
    await page.click("[data-page=library]");
    assert(await urgent.isVisible());
    assert(await minor.isHidden());
    assert.deepEqual(errors, []);
    console.log("OK");
  } finally {
    await browser.close();
  }
}
server.listen(0, "127.0.0.1", () =>
  main()
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    })
    .finally(() => server.close()),
);
