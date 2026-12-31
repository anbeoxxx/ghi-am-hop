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
        [720, 900],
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

          assert.equal(await p.locator("#history button").count(), 0);
          assert.match(await p.innerText("#progress"), /phút 15/);
          await p.click("#updateBrief");
          await p.waitForSelector("#history button");
          await p.locator("#history button").first().click();
          await p.waitForSelector(".source");
          if (width < 560) await p.click("#backBrief");
          await check();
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
          assert.equal(await p.locator(".away").count(), 0);
          await p.uncheck("#haiku");
          await p.check("#haiku");
          await p.waitForSelector("#history button");
          await stop();
          assert.deepEqual(requests, ["GET"]);
          function demo(options) {
            const names = [
              "Chọn địa điểm hội sách",
              "Khu đọc sách thiếu nhi",
              "Đổi sách cũ lấy cây",
              "Góc kể chuyện",
              "Lịch trực gian hàng",
              "Bàn hướng dẫn",
              "Kệ sách cộng đồng",
              "Buổi gặp tác giả",
              "In bản đồ nhỏ",
              "Câu lạc bộ dịch",
              "Tủ sách lưu động",
              "Góc vẽ màu",
              "Quà tặng độc giả",
              "Gửi thư mời",
              "Ngày tổng duyệt",
            ];
            const y = names
              .map((tieu_de, i) => ({
                moc: new Date(i * 8000).toISOString().slice(15, 19),
                tieu_de,
                dien_bien: [
                  {
                    moc: new Date(i * 8000 + 4000).toISOString().slice(15, 19),
                    noi_dung:
                      [
                        "Sân sau thư viện có mái che và đủ chỗ cho tám gian sách.",
                        "Các em có thể ngồi đọc trên thảm cạnh cửa sổ.",
                        "Mỗi bạn mang hai cuốn sách sẽ nhận một chậu cây nhỏ.",
                      ][i] ||
                      "Nhóm sẽ thử bố trí tại sân thư viện vào thứ bảy.",
                  },
                ],
                da_chot:
                  i === 0
                    ? [
                        {
                          moc: "0:06",
                          noi_dung: "Dùng sân sau vào sáng chủ nhật.",
                        },
                      ]
                    : [],
                viec:
                  i === 1
                    ? [
                        {
                          moc: "0:14",
                          noi_dung: "Mai chuẩn bị thảm và gối tựa.",
                        },
                      ]
                    : [],
              }))
              .reverse();
            return real({
              ...options,
              mock: false,
              call: async () => {
                window.sent = (window.sent || 0) + 1;
                return { s: { dang_ban: "demo", y } };
              },
            });
          }
          await p.route("**/summary.mjs", (route) =>
            route.fulfill({
              contentType: "text/javascript",
              body:
                "import {mount as real} from './summary.mjs?original'; export const mount=" +
                demo.toString(),
            }),
          );
          await p.reload();
          await p.check("#haiku");
          await p.click("#start");
          await p.waitForSelector("#progress");
          await p.clock.runFor(16000);
          await hide(true);
          await p.click("#updateBrief");
          await hide(false);
          await p.waitForSelector("#history .away");
          assert.equal(await p.locator("#history .topic").count(), 15);
          await p.clock.runFor(121000);
          assert.equal(await p.locator("#history .away").count(), 0);
          assert.equal(await p.evaluate(() => window.sent), 1);
          await p.click("#updateBrief");
          await p.waitForFunction(() => window.sent === 2);
          assert.match(
            await p.locator(".heading").first().innerText(),
            /hội sách/,
          );
          await check();
          assert(
            await p.evaluate(
              () =>
                document.querySelector("#brief").scrollWidth <=
                document.querySelector("#brief").clientWidth + 1,
            ),
          );
          await p.evaluate(() => document.fonts.ready);
          if (width !== 720)
            await p.screenshot({
              path:
                "web/docs-screens/haiku-theo-y/" +
                width +
                "-" +
                colorScheme +
                ".png",
            });
          await p.evaluate(
            () => (document.querySelector("#brief").scrollTop = 260),
          );
          const scroll = () =>
            p.locator("#brief").evaluate((el) => el.scrollTop);
          const before = await scroll();
          await p.clock.runFor(9000);
          await p.locator("#updateBrief").evaluate((el) => el.click());
          await p.waitForFunction(() => window.sent === 3);
          assert(before > 0);
          assert.equal(await scroll(), before);
          await stop();
          if (width === 420) {
            const fail = colorScheme === "light";
            await p.route("**/summary.mjs", (route) =>
              route.fulfill({
                contentType: "text/javascript",
                body:
                  "import {mount as real} from './summary.mjs?original'; export const mount = options => real({...options,mock:false,call:()=>" +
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
                fail
                  ? "Chưa tổng hợp được, thử lại sau 30 giây"
                  : "Đang tổng hợp…",
              )
              .waitFor();
            await stop();
            assert(
              await p.evaluate(async () => {
                const { io } = await import("/store.mjs");
                return (await io("sessions", "getAll")).length === 4;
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
          if (width === 720 && colorScheme === "light") {
            await p.addInitScript(() => {
              window.AndroidAudio = {
                postMessage(json) {
                  const { cmd, offset } = JSON.parse(json);
                  const state = {
                    id: "native-test",
                    active: true,
                    title: "demo",
                    durationMs: 920000,
                    status: "Đang ghi",
                    offset: 1,
                    tokens: offset
                      ? []
                      : [{ is_final: true, text: "test.", start_ms: 1000 }],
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
                body: "import {mount as real} from './summary.mjs?original';export const mount=options=>real({...options,mock:true})",
              }),
            );
            await p.evaluate(() =>
              localStorage.setItem("haiku2:on:native-test", "1"),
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
            assert.equal(await p.locator("#history .topic").count(), 1);
            await p.click("#updateBrief");
            assert.equal(await p.innerText("#progress"), "Chưa có lời mới");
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
