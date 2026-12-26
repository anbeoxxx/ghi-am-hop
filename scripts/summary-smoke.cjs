// Run from repository root with Chrome and playwright-core installed.
const { chromium } = require("playwright-core"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const server = require("node:http")
  .createServer((req, res) => {
    const file =
      new URL(req.url, "http://localhost").pathname.slice(1) || "index.html";
    if (file.includes("..") || !fs.existsSync("web/" + file)) {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader(
      "content-type",
      file.endsWith("js")
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : file.endsWith(".svg")
            ? "image/svg+xml"
            : file.endsWith("json")
              ? "application/json"
              : "text/html",
    );
    res.end(fs.readFileSync("web/" + file));
  })
  .listen(0, "127.0.0.1", async () => {
    let browser;
    try {
      browser = await chromium.launch({ channel: "chrome" });
      for (const [width, height] of [
        [1280, 800],
        [800, 1280],
        [420, 760],
      ])
        for (const colorScheme of ["light", "dark"]) {
          const p = await browser.newPage({
            viewport: { width, height },
            colorScheme,
            serviceWorkers: "block",
          });
          p.setDefaultTimeout(5000);
          const errors = [],
            requests = [];
          p.on("pageerror", (e) => errors.push(e.message));
          p.on("console", (m) => {
            if (m.type() === "error") errors.push(m.text());
          });
          p.on("request", (r) => {
            if (r.url().includes("summary.mjs") || r.method() === "POST")
              requests.push(r.method());
          });
          await p.clock.install();
          await p.goto(
            "http://127.0.0.1:" + server.address().port + "/?mock=1",
          );
          const check = async () =>
            assert(
              await p.evaluate(
                () =>
                  document.documentElement.scrollWidth <= innerWidth &&
                  document.querySelector(".haiku").offsetHeight >= 44 &&
                  document.querySelector("#record").getBoundingClientRect()
                    .right <= innerWidth,
              ),
            );
          const stop = async () => {
            await p.click("#stop");
            await p.click("#save");
            await p.waitForSelector("#start:enabled");
            assert.equal(await p.isChecked("#haiku"), false);
            assert(
              await p.evaluate(async () => {
                const { io } = await import("/store.mjs");
                const all = await io("sessions", "getAll");
                return all.length && all.every((x) => !x.recording);
              }),
            );
          };
          await check();
          await p.click("#start");
          await p.clock.runFor(4100);
          await check();
          await stop();
          assert.deepEqual(requests, []);
          await p.check("#haiku");
          await p.click("#start");
          await p.waitForSelector("#progress");
          await p.clock.runFor(15000);
          await p.waitForSelector("#history button");
          await check();
          await p.locator("#history button").first().click();
          await p.waitForSelector(".source");
          await check();
          if (width < 560) await p.click("#backBrief");
          else assert(await p.isVisible("#brief"));
          if (width === 1280 && colorScheme === "light") {
            const hide = (hidden) =>
              p.evaluate((hidden) => {
                Object.defineProperty(document, "hidden", {
                  configurable: true,
                  value: hidden,
                });
                document.dispatchEvent(new Event("visibilitychange"));
              }, hidden);
            await hide(true);
            await p.clock.runFor(12000);
            await hide(false);
            await p.waitForSelector("#history .away");
            await p.clock.runFor(121000);
            assert.equal(await p.locator("#history .away").count(), 0);
          }
          await p.uncheck("#haiku");
          await check();
          await p.clock.runFor(5000);
          await p.check("#haiku");
          await p.waitForSelector("#history small");
          const layout = () =>
            p.evaluate(() => {
              const buttons = [
                ...document.querySelectorAll(".briefTools button"),
              ].filter((b) => b.offsetWidth);
              return buttons.every((b, i) => {
                const rect = b.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(b);
                return (
                  rect.right <= innerWidth &&
                  range.getClientRects().length === 1 &&
                  (!i ||
                    buttons[i - 1].getBoundingClientRect().right <= rect.left)
                );
              });
            });
          assert(await layout());
          await p.click("#reviewBrief");
          assert(await p.isDisabled("#updateBrief"));
          assert(await p.isDisabled("#reviewBrief"));
          assert(await layout());
          await p.evaluate(() => {
            document.querySelector("#reviewBrief").textContent =
              "Đang rà lại 1/2…";
          });
          assert(await layout());
          await p.clock.runFor(2100);
          assert.match(await p.textContent("#progress"), /^Đã rà lại đến /);
          assert.equal(await p.locator("#history small").count(), 0);
          await p.screenshot({
            path:
              "web/docs-screens/ra-lai-" + width + "-" + colorScheme + ".png",
          });
          await check();
          await stop();
          assert.deepEqual(requests, ["GET"]);
          if (width === 420) {
            const fail = colorScheme === "light";
            await p.route("**/summary.mjs", (route) =>
              route.fulfill({
                contentType: "text/javascript",
                body:
                  "export {snapshot} from './summary.mjs?original'; import {mount as real} from './summary.mjs?original'; export const mount = options => real({...options,mock:false,call:()=>" +
                  (fail ? "Promise.reject(Error())" : "new Promise(()=>{})") +
                  "})",
              }),
            );
            await p.reload();
            await p.click("#start");
            await p.check("#haiku");
            await p.waitForSelector("#progress");
            await p.clock.runFor(7500);
            await p.click("#updateBrief");
            await p
              .getByText(
                fail ? "Chưa tóm tắt được, máy vẫn đang ghi" : "Đang tóm tắt…",
              )
              .waitFor();
            await stop();
            assert(
              await p.evaluate(async () => {
                const { io } = await import("/store.mjs");
                return (await io("sessions", "getAll")).length === 3;
              }),
            );
            console.log(
              "stop and save",
              fail ? "rejection" : "never resolves",
              "OK",
            );
            await p.setViewportSize({ width: 340, height: 480 });
            assert.equal(await p.locator(".haiku").isVisible(), false);
            assert.equal(
              await p.locator("#record .controls button:visible").count(),
              3,
            );
          }
          if (width === 800 && colorScheme === "light") {
            await p.addInitScript(() => {
              window.AndroidAudio = {
                postMessage(json) {
                  const { cmd, offset } = JSON.parse(json);
                  const state = {
                    id: "native-test",
                    active: true,
                    title: "demo",
                    durationMs: 2000,
                    status: "Đang ghi",
                    offset: 1,
                    tokens: offset
                      ? []
                      : [{ is_final: true, text: "test", start_ms: 1000 }],
                  };
                  this.onmessage({
                    data: JSON.stringify(cmd === "read" ? state : { jobs: [] }),
                  });
                },
              };
            });
            await p.route("**/summary.mjs", (route) =>
              route.fulfill({
                contentType: "text/javascript",
                body: "export {snapshot} from './summary.mjs?original'; import {mount as real} from './summary.mjs?original';export const mount=options=>real({...options,mock:true})",
              }),
            );
            await p.evaluate(() =>
              localStorage.setItem("haiku:on:native-test", "1"),
            );
            await p.evaluate(() =>
              localStorage.setItem(
                "haiku:native-test",
                JSON.stringify({
                  state: { dang_ban: "", diem_chinh: [], dien_bien: [] },
                  on: true,
                  from: 0,
                  epoch: 1,
                  seen: 0,
                  pending: [],
                  context: "",
                  gaps: [],
                  added: [],
                }),
              ),
            );
            await p.goto(p.url().split("?")[0]);
            await p.waitForSelector("#progress");
            await p.clock.runFor(11500);
            await p.waitForSelector("#history button");
            await p.reload();
            await p.waitForSelector("#history button");
            await p.clock.runFor(15000);
            assert(await p.isChecked("#haiku"));
            assert.equal(await p.locator("#history button").count(), 1);
            await p.click("#reviewBrief");
            await p.clock.runFor(2100);
            assert.match(
              await p.textContent("#progress"),
              /^Đã rà lại đến 0:01/,
            );
            assert.equal(await p.locator("#history button").count(), 1);
            console.log("native reload without duplicate OK");
          }
          assert.deepEqual(errors, []);
          console.log(width, height, colorScheme, "OK");
          await p.close();
        }
    } catch (e) {
      console.error(e);
      process.exitCode = 1;
    } finally {
      await browser?.close();
      server.close();
    }
  });
