// Run from repository root with Chrome and playwright-core installed.
const { chromium } = require("playwright-core"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const latin = fs
  .readFileSync("web/style.css", "utf8")
  .match(/@font-face\s*\{[^}]*\}/gi)
  .filter((face) => face.includes("-latin-"));
assert.equal(latin.length, 5);
for (const face of latin) {
  const ranges = face.match(/unicode-range:\s*([^;]+)/i)[1];
  for (const range of ranges.split(",")) {
    const [, first, last] = range
      .trim()
      .match(/^U\+([\da-f?]+)(?:-([\da-f]+))?$/i);
    const low = parseInt(first.replaceAll("?", "0"), 16);
    const high = parseInt(last ?? first.replaceAll("?", "f"), 16);
    assert(
      high < 0x300 || low > 0x36f,
      "Latin covers combining marks " + range,
    );
  }
}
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

      const url = "http://127.0.0.1:" + server.address().port + "/?mock=1";
      for (const colorScheme of ["light", "dark"]) {
        const p = await browser.newPage({
          colorScheme,
          reducedMotion: "reduce",
        });
        p.setDefaultTimeout(5000);
        await p.clock.install();
        await p.goto(url);
        await p.evaluate(async () => {
          await navigator.serviceWorker.ready;
          await document.fonts.ready;
        });
        const shot = async (name) => {
          await p.evaluate(() => document.fonts.ready);
          const { width, height } = p.viewportSize();
          if (name)
            await p.screenshot({
              path:
                "web/docs-screens/so-hop/" +
                width +
                "x" +
                height +
                "-" +
                name +
                ".png",
            });
        };
        async function size(width, height) {
          await p.setViewportSize({ width, height });
          await p.evaluate(() => document.fonts.ready);
          const errors = await p.evaluate(() => {
            const bad = [];
            if (document.documentElement.scrollWidth > innerWidth)
              bad.push("overflow");
            const rects = [];
            for (const e of document.querySelectorAll(
              "header button,#title,.console button,#haiku,.meter,#demo",
            )) {
              const r = e.getBoundingClientRect();
              if (!r.width) continue;
              if (
                r.left < 0 ||
                r.top < 0 ||
                r.right > innerWidth ||
                r.bottom > innerHeight ||
                (e.matches("button,input") && (r.width < 44 || r.height < 44))
              )
                bad.push(e.id + " " + JSON.stringify(r));
              for (const [id, b] of rects)
                if (
                  b.left < r.right &&
                  r.left < b.right &&
                  b.top < r.bottom &&
                  r.top < b.bottom
                )
                  bad.push(id + " overlaps " + e.id);
              rects.push([e.id, r]);
            }
            return bad;
          });
          assert.deepEqual(
            errors,
            [],
            width + "x" + height + " " + errors.join(","),
          );
        }
        const light = colorScheme === "light";
        for (const width of [1280, 800]) {
          for (const [w, h] of [
            [360, 560],
            [420, 420],
            [290, 110],
            [110, 290],
            [420, 760],
            [1480, 924],
            [1366, 768],
          ])
            await size(w, h);
          await size(width, width === 1280 ? 800 : 1280);
          await p.click("#toggleTheme");
          assert.equal(await p.inputValue("#theme"), light ? "dark" : "light");
          await p.click("#toggleTheme");
          await p.click("#start");
          await p.clock.runFor(7500);
          await p.check("#haiku");
          await p.waitForSelector("#progress");
          await p.clock.runFor(24000);
          await p.click("#updateBrief");
          await p.waitForSelector("#history button");
          for (const [w, h, name] of [
            [1480, 924],
            [1366, 768],
            [420, 420],
            [290, 110, "sieu-nho-ngang"],
            [110, 290, "sieu-nho-doc"],
            [420, 760, "vua-bat"],
            [800, 1280, "doc-bat"],
            [1280, 800, light ? "rong-bat" : "rong-bat-toi"],
          ]) {
            await size(w, h);
            if (width === 1280 && name && (light || w === 1280))
              await shot(name);
          }
          await size(width, width === 1280 ? 800 : 1280);
          await p.locator("#history button").first().click();
          assert(await p.isVisible("#brief"));
          assert(
            await p.evaluate(() => {
              const a = document
                  .querySelector(".source")
                  .getBoundingClientRect(),
                b = document.querySelector("#feed").getBoundingClientRect();
              return a.top < b.bottom && b.top < a.bottom;
            }),
          );
          await p.click("#pause");
          await p.waitForSelector(".paused");
          await p.click("#pause");
          await p.waitForSelector(".recording:not(.paused)");
          const title = "Họp nhóm " + width;
          await p.fill("#title", title);
          await p.uncheck("#haiku");
          await p.clock.runFor(4100);
          if (width === 1280 && light) {
            await shot("rong-tat");
            await size(420, 760);
            await shot("vua-tat");
            await size(1280, 800);
          }
          await p.click("#stop");
          await p.click("#save");
          await p.waitForSelector("#start:enabled");
          if (width === 1280)
            await p
              .locator("#recent button")
              .filter({ hasText: title })
              .first()
              .click();
          if (width === 1280) await p.click("#close");
          await p.click("[data-page=library]");
          await p.locator("#cards h2").filter({ hasText: title }).waitFor();
          if (light && width === 1280) {
            await shot("danh-sach");
            await p.click("[data-page=settings]");
            await shot("cai-dat");
          }
          await p.click("[data-page=record]");
        }
        await p.context().setOffline(true);
        await p.reload();
        await p.waitForSelector("#start:enabled");
        assert(
          await p.evaluate(async () => {
            for (const font of [
              "500 26px Literata",
              "700 32px Literata",
              '400 18px "Source Sans 3"',
              '600 16px "Source Sans 3"',
              '700 18px "Source Sans 3"',
            ])
              if ((await document.fonts.load(font, "Tiếng Việt")).length < 2)
                return false;
            return true;
          }),
        );
        console.log(colorScheme, "OK");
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
