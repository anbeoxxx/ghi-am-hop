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
        window.emit = (data) =>
          port.dispatchEvent(new MessageEvent("message", { data }));
        window.outputs = [
          {
            id: "{hp}",
            n: "Headphones (QCC3095)",
            level: 0.2,
            apps: ["Teams"],
            isDefault: true,
          },
          { id: "{sp}", n: "Speakers (Realtek Audio)", level: 0, apps: [] },
          {
            id: "{lg}",
            n: "LG FHD (NVIDIA High Definition Audio)",
            level: 0,
            apps: [],
          },
        ];
        window.programs = [
          { id: "ms-teams.exe", n: "Microsoft Teams", level: 0.2 },
          { id: "webex.exe", n: "Webex", level: 0 },
          { id: "chrome.exe", n: "Google Chrome", level: 0 },
        ];
        window.scan = () => emit({ devices: outputs, apps: programs });
        port.postMessage = (message) => {
          (window.messages ??= []).push(message);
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
                window.input=options.input;ctx = new AudioContext({ sampleRate: 16000 });
                mix = await appInput(ctx, ctx.createGain(), options.input);
                return rec.start();
              },
              cut:rec.cut, setSource(id) {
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
      const click = (id) => p.click("#" + id);
      const choose = async (id) => {
        await click(
          (await p.isVisible("#audioSource")) ? "audioSource" : "online",
        );
        await p.click('[data-s="' + id + '"]');
      };
      const start = async () => {
        await click("start");
        await p.waitForSelector("#record.recording #stop:enabled");
      };
      const end = async () => {
        await click("stop");
        await click("save");
        await p.waitForSelector("#start:enabled");
      };
      await choose("ms-teams.exe");
      await start();
      assert(await p.isDisabled("#audioSource"));
      await end();
      await p.route("**/api.mjs", async (route) => {
        const body = fs
          .readFileSync("web/api.mjs", "utf8")
          .replace(
            's.error = "";',
            's.error = ""; if(window.fail){s.error="Failed to fetch";return;}',
          );
        await route.fulfill({ contentType: "text/javascript", body });
      });
      await p.goto(url + "&shell=new");
      const shot = async (name) => {
        console.log(name);
        for (const [width, height] of [
          [1280, 800],
          [720, 700],
          [420, 760],
          [290, 110],
        ]) {
          await p.setViewportSize({ width, height });
          for (const colorScheme of ["light", "dark"]) {
            await p.emulateMedia({ colorScheme });
            await p.screenshot({
              path:
                "web/docs-screens/hai-luong/" +
                name +
                "-" +
                width +
                "-" +
                colorScheme +
                ".png",
            });
          }
          const bad = await p.evaluate(() =>
            [...document.querySelectorAll("button")]
              .filter(
                (b) =>
                  b.offsetWidth &&
                  (b.offsetHeight < 44 ||
                    b.offsetWidth < 44 ||
                    b.scrollWidth > b.clientWidth + 1),
              )
              .map((b) => b.id || b.innerText),
          );
          assert.deepEqual(bad, [], name + " " + width + " " + bad);
        }
        await p.setViewportSize({ width: 1280, height: 800 });
      };
      await shot("idle");
      assert.match(await p.innerText("#dark"), /Màn hình đen/);
      assert.match(await p.textContent("#updateBrief"), /Cập nhật tóm tắt/);
      assert.match(await p.textContent("#reviewBrief"), /Rà lại toàn bộ/);
      await start();
      assert(
        await p.evaluate(() => window.input.id === "mic" && window.input.mic),
      );
      assert(!(await p.isVisible("#mic")));
      await click("stop");
      await p.hover("#save");
      assert.equal(
        await p
          .locator("#save")
          .evaluate((b) => getComputedStyle(b).backgroundColor),
        "rgb(184, 30, 39)",
      );
      await p.keyboard.press("Escape");
      await end();
      await shot("saved");
      await click("online");
      assert.equal(await mic(), "false");
      await p.evaluate(() => {
        programs[0].level = 0;
        programs[2].level = 0.2;
        scan();
      });
      assert.match(await p.innerText("#start"), /Chrome/);
      await p.evaluate(() => {
        programs[2].level = 0;
        scan();
      });
      assert.match(await p.innerText("#start"), /Toàn bộ/);
      await p.evaluate(() => {
        programs[0].level = 0.25;
        scan();
      });
      await click("mix");
      await p.click("[data-h=off]");
      await click("online");
      assert(
        await p.evaluate(
          () =>
            messages.filter((x) => x.startsWith("gah:")).at(-1) === "gah:hide",
        ),
      );
      await click("online");
      await click("guide");
      assert(await p.isVisible("#cable ol"));
      await p.evaluate(() => (document.getElementById("cable").open = false));
      await p.click("[data-page=record]");
      await click("online");
      assert.equal(
        await p.locator("#picker [aria-checked=true]").getAttribute("data-s"),
        "ms-teams.exe",
      );
      await p.waitForSelector("#picker .vu.on");
      await shot("online");
      await choose("webex.exe");
      await p.evaluate(() => scan());
      assert.match(await p.innerText("#start"), /Webex/);
      await start();
      await shot("record");
      await p.evaluate(() => {
        programs[1].muted = true;
        scan();
      });
      await p.waitForSelector("#hint span:text('Volume Mixer')");
      await p.evaluate(() => {
        programs[1].muted = false;
        scan();
      });
      await p.waitForSelector("#hint", { state: "hidden" });
      await p.evaluate(() => {
        const now = performance.now.bind(performance);
        window.delta = 11000;
        performance.now = () => now() + delta;
      });
      await p.waitForSelector(".trouble");
      await shot("quiet");
      await p.evaluate(() => {
        window.input.level(0.2);
        delta += 12000;
      });
      await p.waitForSelector(".trouble", { state: "detached" });
      await p.evaluate(() => (delta += 50000));
      await p.waitForSelector(".trouble");
      await p.context().setOffline(true);
      await p.waitForFunction(
        () =>
          document.querySelector("#status").innerText.includes("Mất mạng") &&
          document
            .querySelector("#status")
            .innerText.includes("Không có tiếng"),
      );
      await p.evaluate(() => window.input.level(0.2));
      await shot("offline");
      await p.context().setOffline(false);
      await click("mic");
      await p.click("[data-h=ack]");
      await choose("device:{hp}");
      await choose("chrome.exe");
      await p.evaluate(() => emit({ audioError: true, source: "chrome.exe" }));
      await p.waitForFunction(() =>
        document.querySelector("#hint").innerText.includes("Đã quay lại"),
      );
      await p.evaluate(() => {
        outputs[1].n = "<img src=x>";
        scan();
      });
      await choose("device:{sp}");
      assert.equal(await p.locator("#audioSource img, #feed img").count(), 0);
      await choose("ms-teams.exe");
      await click("pause");
      await p.evaluate(() => (delta += 301000));
      await p.waitForFunction(() =>
        document.querySelector("#status").innerText.includes("5 phút"),
      );
      await click("pause");
      await click("cut");
      await shot("ask-cut");
      await click("cut");
      await click("confirmCut");
      await p.waitForSelector("#saved strong:text('Đã cắt')");
      await shot("cut");
      await p.click("[data-page=library]");
      await p.fill("#search", "ke HOACH");
      await p.waitForSelector("#cards .primary");
      assert.equal(
        await p.locator("#cards article").first().locator(".primary").count(),
        1,
      );
      await p.locator("#cards .more").first().click();
      assert.equal(
        await p.locator(".show .rowMenu").getByText("Đổi tên").count(),
        1,
      );
      await p.locator("#cards .more").first().click();
      await p.fill("#search", "");
      assert(await p.isVisible("#pause"));
      await p.locator("#cards .primary").first().click();
      await p.waitForSelector("#reader");
      assert(await p.isVisible("#stop"));
      await click("close");
      await shot("library");
      await p.click("[data-page=settings]");
      assert(
        (await p.isVisible("#stop")) &&
          !(await p.evaluate(() => document.getElementById("cable").open)),
      );
      await p.click("[data-page=record]");
      assert.match(await p.textContent(".haiku"), /Tóm tắt trực tiếp/);
      await p.evaluate(() => (window.fail = true));
      await end();
      await p.waitForSelector("#saved.error");
      assert(!(await p.isVisible("#mic")) && !(await p.isVisible("#hint")));
      assert(!/Failed to fetch/.test(await p.innerText("body")));
      await shot("failed");
      await p.evaluate(() => (window.fail = false));
      await p.click(".retry");
      await p.waitForSelector("#saved:not(.error)");
      await p.click("#recent button");
      await p.waitForSelector("#recent .active");
      await p.waitForSelector("#reader pre");
      await p.keyboard.press("Escape");
      await start();
      assert(
        await p.evaluate(() => window.input.id === "mic" && window.input.mic),
      );
      await p.setViewportSize({ width: 290, height: 110 });
      await click("stop");
      assert.match(await p.innerText("#mini"), /lần nữa/);
      await click("stop");
      await p.waitForSelector("#start:enabled");
      const android = await browser.newPage({ serviceWorkers: "block" });
      android.setDefaultTimeout(5000);
      await android.addInitScript(() => {
        let state = {},
          jobs = [];
        window.AndroidAudio = {
          postMessage(message) {
            const data = JSON.parse(message);
            let result = {};
            if (data.cmd === "settings")
              result = { backend: "local", code: "mock" };
            if (data.cmd === "read") result = state;
            if (data.cmd === "start")
              state = {
                ...data,
                active: true,
                offset: 1,
                tokens: [],
                durationMs: 2000,
                status: "Đang ghi",
              };
            if (data.cmd === "stop") {
              state.active = false;
              jobs = [
                {
                  job: data.id,
                  title: state.title,
                  startedAt: state.startedAt,
                  phase: "upload",
                  percent: 45,
                  type: "record",
                },
              ];
            }
            if (data.cmd === "transfers") result = { jobs };
            this.onmessage({ data: JSON.stringify(result) });
          },
        };
      });
      await android.goto(url.split("?")[0]);
      await android.click("#start");
      await android.waitForSelector("#stop:enabled");
      assert(
        !(await android.isVisible("#cut")) &&
          !(await android.isVisible("#online")),
      );
      await android.click("#stop");
      await android.click("#save");
      await android.waitForSelector("#start:enabled");
      await android.click("[data-page=library]");
      await android.waitForSelector("#cards :text('45%')");
      await android.close();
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
