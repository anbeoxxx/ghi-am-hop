const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const fs = require("fs");
const server = require("http")
  .createServer((req, res) => {
    const name =
      new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
    if (name.includes("..") || !fs.existsSync("web/" + name)) {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader(
      "content-type",
      name.endsWith("js")
        ? "text/javascript"
        : name.endsWith("css")
          ? "text/css"
          : "text/html",
    );
    res.end(fs.readFileSync("web/" + name));
  })
  .listen(0, "127.0.0.1", async () => {
    let browser;
    try {
      browser = await chromium.launch({
        channel: "chrome",
        args: [
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
        ],
      });
      const p = await browser.newPage({ serviceWorkers: "block" });
      p.setDefaultTimeout(5000);
      p.on("pageerror", (e) => {
        console.error(e);
        process.exitCode = 1;
      });
      const url = "http://127.0.0.1:" + server.address().port + "/?mock=1";
      await p.goto(url);
      assert.equal(await p.locator("#mic").count(), 0);
      await p.goto(url + "&nguon=1");
      const mic = () => p.getAttribute("#mic", "aria-checked");
      const choose = async (id) => {
        await p.click("#source");
        await p.click('[data-s="' + id + '"]');
      };
      await p.click("#mic");
      assert.equal(await mic(), "true");
      await choose("all");
      assert.equal(await mic(), "false");
      await p.click("#mic");
      await p.click("[data-h=off]");
      assert.equal(await mic(), "false");
      await choose("mic");
      assert.equal(await mic(), "true");
      await choose("ms-teams.exe");
      await p.click("#mic");
      await p.click("[data-h=ack]");
      assert.equal(await mic(), "true");
      await p.click("#mic");
      for (const [width, height] of [
        [1280, 800],
        [720, 700],
        [420, 760],
        [360, 260],
        [1000, 600],
        [359, 600],
        [700, 259],
      ]) {
        await p.setViewportSize({ width, height });
        assert.equal(
          await p.isVisible("#source"),
          width >= 360 && height >= 260,
        );
        const check = await p.evaluate(() =>
          [
            ...document.querySelectorAll(
              ".console,#clock,#source,#start,.haiku",
            ),
          ]
            .filter(
              (e) =>
                e.offsetWidth &&
                (e.scrollWidth > e.clientWidth + 1 ||
                  e.getBoundingClientRect().bottom > innerHeight + 1),
            )
            .map((e) => [
              e.id || e.className,
              e.scrollWidth,
              e.clientWidth,
              e.getBoundingClientRect().bottom,
            ]),
        );
        assert.deepEqual(
          check,
          [],
          width + "x" + height + JSON.stringify(check),
        );
        if (
          process.argv.includes("--shots") &&
          [1280, 720, 420].includes(width)
        ) {
          if (width === 1280) await p.click("#source");
          for (const colorScheme of ["light", "dark"]) {
            await p.emulateMedia({ colorScheme });
            await p.waitForTimeout(300);
            await p.screenshot({
              path:
                "web/docs-screens/nguon-tieng/" +
                width +
                "x" +
                height +
                "-" +
                colorScheme +
                ".png",
            });
          }
          if (width === 1280) await p.keyboard.press("Escape");
        }
      }
      await p.setViewportSize({ width: 720, height: 700 });
      await p.click("#start");
      await p.waitForSelector("#source:disabled");
      await p.click("#mic");
      assert.equal(await mic(), "true");
      await p.click("#stop");
      await p.click("#save");
      await p.click("#newMeeting");
      assert.match(await p.innerText("#source"), /Teams/);
      await p.reload();
      assert.equal(await mic(), "true");
      for (const [mode, pattern] of [
        ["mute", /Volume Mixer/],
        ["gone", /đã đóng/],
        ["quiet", /Chưa nghe thấy/],
      ]) {
        await p.goto(url + "&nguon=1&sit=" + mode);
        await choose("ms-teams.exe");
        await p.click("#start");
        console.log(mode);
        await p.waitForSelector("#record.recording");
        if (mode === "quiet")
          await p.evaluate(() => {
            const now = performance.now.bind(performance);
            performance.now = () => now() + 21000;
          });
        await p.waitForFunction(() => !document.getElementById("hint").hidden);
        assert.match(await p.innerText("#hint"), pattern);
      }
      await p.goto(url);
      const cdp = await p.context().newCDPSession(p);
      const { windowId } = await cdp.send("Browser.getWindowForTarget");
      await cdp.send("Browser.setWindowBounds", {
        windowId,
        bounds: { windowState: "minimized" },
      });
      assert.equal(
        (await cdp.send("Browser.getWindowBounds", { windowId })).bounds
          .windowState,
        "minimized",
      );
      const measured = await p.evaluate(async () => {
        const { appInput } = await import("./input.mjs");
        const ctx = new AudioContext({ sampleRate: 16000 });
        await ctx.resume();
        await ctx.audioWorklet.addModule("./pcm.js");
        const pcm = new AudioWorkletNode(ctx, "pcm", { numberOfOutputs: 0 });
        let peak = 0;
        pcm.port.onmessage = ({ data }) =>
          (peak = Math.max(peak, ...new Int16Array(data)));
        const port = new EventTarget();
        port.postMessage = () => {};
        const input = await appInput(
          ctx,
          pcm,
          {
            id: "all",
            mic: false,
            level() {},
            micError() {
              throw Error("mic");
            },
          },
          port,
        );
        const rec = new MediaRecorder(input.stream, {
          mimeType: "audio/webm;codecs=opus",
        });
        const blob = new Promise(
          (resolve) => (rec.ondataavailable = (e) => resolve(e.data)),
        );
        rec.start();
        const wave = Int16Array.from(
          { length: 1600 },
          (_, i) => 8000 * Math.sin((i * Math.PI) / 8),
        );
        const packet = btoa(
          String.fromCharCode(...new Uint8Array(wave.buffer)),
        );
        for (let i = 0; i < 10; i++) {
          port.dispatchEvent(
            new MessageEvent("message", { data: { pcm: packet } }),
          );
          await new Promise((r) => setTimeout(r, 100));
        }
        rec.stop();
        const file = await ctx.decodeAudioData(
          await (await blob).arrayBuffer(),
        );
        input.close();
        await ctx.close();
        return [peak, Math.max(...file.getChannelData(0)), file.duration];
      });
      console.log(measured);
      assert(measured[0] > 7000 && measured[1] > 0.15 && measured[2] > 0.7);
    } catch (e) {
      console.error(e);
      process.exitCode = 1;
    } finally {
      await browser?.close();
      server.close();
    }
  });
