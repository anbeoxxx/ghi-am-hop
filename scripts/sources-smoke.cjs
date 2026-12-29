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
      // Drive the real picker with WebView messages. Only the recorder is a stub.
      await p.addInitScript(() => {
        const version = new URLSearchParams(location.search).get("shell");
        if (!version) return;
        window.gahAudioVersion = 1;
        window.gahCanSwitch = version === "new";
        const port = new EventTarget();
        window.chrome.webview = port;
        window.emit = (data) => port.dispatchEvent(new MessageEvent("message", { data }));
        window.outputs = [
          { id: "{hp}", n: "Headphones (QCC3095)", level: 0.2, apps: ["Teams"], isDefault: true },
          { id: "{sp}", n: "Speakers (Realtek Audio)", level: 0, apps: [] },
          { id: "{lg}", n: "LG FHD (NVIDIA High Definition Audio)", level: 0, apps: [] },
        ];
        window.programs = [
          { id: "ms-teams.exe", n: "Microsoft Teams", level: 0.2 },
          { id: "webex.exe", n: "Webex", level: 0 },
          { id: "chrome.exe", n: "Google Chrome", level: 0 },
        ];
        window.scan = () => emit({ devices: outputs, apps: programs });
        port.postMessage = (message) => {
          if (message === "gah:watch") scan();
        };
        window.switches = [];
      });
      await p.route("**/demo.mjs", async (route) => {
        const body = `
          import { appInput } from "./input.mjs";
          import { demo as tokens } from "./demo.mjs?tokens";
          export function demo(options) {
            const rec = tokens(options);
            let mix, ctx;
            return {
              async start() {
                ctx = new AudioContext({ sampleRate: 16000 });
                mix = await appInput(ctx, ctx.createGain(), options.input);
                return rec.start();
              },
              setSource(id) {
                window.switches.push(id);
                return mix.setSource(id);
              },
              setMic(on) { return mix.setMic(on); },
              pause() { mix.pause(true); rec.pause(); },
              resume() { mix.pause(false); rec.resume(); },
              stop() { mix.close(); ctx.close(); rec.stop(); },
            };
          }
        `;
        await route.fulfill({ contentType: "text/javascript", body });
      });
      await p.goto(url + "&shell=old");
      assert.equal(await p.locator("input#source").count(), 1);
      const mic = () => p.getAttribute("#mic", "aria-checked");
      const choose = async (id) => {
        await p.click("#audioSource");
        await p.click('[data-s="' + id + '"]');
      };
      await p.click("#audioSource");
      assert.equal(await p.locator("[data-s^='device:']").count(), 0);
      await p.keyboard.press("Escape");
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
      await p.click("#start");
      await p.waitForSelector("#audioSource:disabled");
      await p.click("#mic");
      assert.equal(await mic(), "true");
      await p.click("#stop");
      await p.click("#save");
      await p.click("#newMeeting");
      assert.match(await p.innerText("#audioSource"), /Teams/);
      await p.goto(url + "&shell=new");
      await choose("device:{hp}");
      assert.equal(await mic(), "false");
      assert.match(await p.innerText("#audioSource"), /QCC3095/);
      await p.click("#mic");
      await p.click("[data-h=ack]");
      await choose("device:{sp}");
      assert.equal(await mic(), "true");
      await p.click("[data-h=off]");
      await choose("mic");
      await p.click("#start");
      await p.waitForSelector("#record.recording");
      await choose("device:{hp}");
      assert.equal(await mic(), "false");
      await p.waitForSelector("#feed .sw");
      assert.match(await p.innerText("#feed .sw"), /^\d+:\d\d:\d\d · Chuyển sang Headphones/);
      for (const [width, height] of [
        [1280, 800],
        [720, 700],
        [420, 860],
        [360, 260],
        [1000, 600],
        [359, 600],
        [700, 259],
      ]) {
        await p.setViewportSize({ width, height });
        assert.equal(
          await p.isVisible("#audioSource"),
          width >= 360 && height >= 260,
        );
        const check = await p.evaluate(() =>
          [
            ...document.querySelectorAll(
              ".console,#clock,#audioSource,#start,.haiku",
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
        if ([1280, 420].includes(width)) {
          await p.click("#audioSource");
          await p.waitForSelector('[data-s="device:{hp}"] .vu.on');
          assert.match(await p.innerText('[data-s="device:{hp}"] small'), /Đang dùng, Teams/);
          assert.equal(await p.locator("#picker h3").count(), 3);
          await p.waitForFunction(() => document.querySelector('[data-s="mic"] .vu.on'));
          const menu = await p.locator("#picker").boundingBox();
          const source = await p.locator("#audioSource").boundingBox();
          assert.ok(menu.y + menu.height <= source.y);
          for (const colorScheme of ["light", "dark"]) {
            await p.emulateMedia({ colorScheme });
            await p.waitForTimeout(300);
            assert.deepEqual(await p.evaluate(() => {
              const nodes = document.querySelectorAll("#picker, #picker button, #picker b, #picker small, #audioSource b, .console, #mic");
              return Array.from(nodes).filter((n) => n.scrollWidth > n.clientWidth + 1 ||
                n.scrollHeight > n.clientHeight + 1 || n.getBoundingClientRect().bottom > innerHeight).map(n => [n.id || n.tagName, n.scrollWidth, n.clientWidth,n.scrollHeight,n.clientHeight,n.getBoundingClientRect().bottom]);
            }), []);
            if (process.argv.includes("--shots")) await p.screenshot({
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
          await p.keyboard.press("Escape");
        }
      }
      await p.setViewportSize({ width: 720, height: 700 });
      await p.evaluate(() => {
        outputs.shift();
        emit({ endpoint: outputs[0].n });
        scan();
      });
      await p.waitForSelector("#hint:visible");
      assert.match(await p.innerText("#hint"), /Tai nghe đã rút.*Realtek/);
      await choose("device:{sp}");
      await p.evaluate(() => {
        const now = performance.now.bind(performance);
        performance.now = () => now() + 6000;
      });
      await p.waitForFunction(() => document.getElementById("hint").innerText.includes("vạch sóng"));
      await p.evaluate(() => { outputs[0].muted = true; scan(); });
      const checkMute = async () => {
        await p.waitForFunction(() => document.querySelector("#hint").innerText.includes("đang bị tắt tiếng trong Windows"));
        assert.doesNotMatch(await p.innerText("#hint"), /Chưa nghe thấy/);
      };
      await checkMute();
      await p.click("#audioSource");
      assert.match(await p.innerText('[data-s="device:{sp}"] small'), /Đang tắt tiếng/);
      await p.keyboard.press("Escape");
      await p.click("#mic");
      await choose("ms-teams.exe");
      assert.equal(await mic(), "true");
      await p.evaluate(() => emit({ endpoint: outputs[0].n, endpointId: outputs[0].id }));
      await checkMute();
      await p.click("#pause");
      await p.waitForSelector("#record.paused");
      await choose("all");
      assert.equal(await mic(), "true");
      await choose("mic");
      await p.click("#pause");
      await p.waitForSelector("#record.recording:not(.paused)");
      assert.deepEqual(await p.evaluate(() => window.switches), [
        "device:{hp}", "device:{sp}", "ms-teams.exe", "all", "mic",
      ]);
      assert.equal(await p.locator("#feed .sw").count(), 5);
      await p.evaluate(() => {
        outputs[0].n = '<img src=x onerror="alert(1)">';
        scan();
      });
      await choose("device:{sp}");
      assert.equal(await p.locator("#audioSource img, #feed img").count(), 0);
      assert.match(await p.innerText("#audioSource"), /<img/);
      await p.evaluate(() => {
        navigator.mediaDevices.getUserMedia = async () => { throw Error("denied"); };
      });
      await choose("mic");
      await p.waitForFunction(() => document.querySelector("#hint").innerText.includes("Không chuyển được"));
      assert.match(await p.innerText("#audioSource"), /<img/);
      assert.equal(await mic(), "false");
      assert.equal(await p.locator("#feed .sw").count(), 6);
      await choose("chrome.exe");
      await p.evaluate(() => emit({ audioError: true, source: "chrome.exe" }));
      await p.waitForFunction(() => document.querySelector("#hint").innerText.includes("Đã quay lại"));
      assert.match(await p.innerText("#audioSource"), /<img/);
      await p.click("#stop");
      await p.click("#save");
      await p.click("#newMeeting");
      await p.reload();
      assert.equal(await mic(), "true");
      for (const [mode, pattern] of [
        ["mute", /Volume Mixer/],
        ["gone", /đã đóng/],
        ["quiet", /Chưa nghe thấy/],
      ]) {
        await p.goto(url + "&shell=old");
        await choose("ms-teams.exe");
        await p.click("#start");
        await p.evaluate((mode) => {
          if (mode === "mute") programs[0].muted = true;
          if (mode === "gone") programs.shift();
          scan();
        }, mode);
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
