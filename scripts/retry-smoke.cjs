const { chromium } = require("playwright-core"),
  fs = require("fs");
const srv = require("http")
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
    let b;
    try {
      b = await chromium.launch({ channel: "chrome" });
      const assert = require("node:assert/strict");
      const errors = [];
      for (const modern of [true, false]) {
        const p = await b.newPage({ serviceWorkers: "block" });
        p.setDefaultTimeout(5500);
        p.on("pageerror", (e) => errors.push(e.message));
        await p.addInitScript((modern) => {
          window.calls = [];
          window.jobs = [{
            job: "test", type: "record", title: "Họp nhóm",
            startedAt: "2026-12-31T09:12:00+07:00", durationMs: 5460000,
            phase: "waiting", percent: 0,
            ...(modern ? { canRetry: true, reason: "", attempts: 0, failedAt: 0, running: false } : {}),
          }];
          window.AndroidAudio = {
            postMessage(text) {
              const msg = JSON.parse(text);
              if (msg.cmd === "retry") calls.push(msg);
              const result = msg.cmd === "transfers" ? { jobs } : {};
              this.onmessage({ data: JSON.stringify(result) });
            },
          };
        }, modern);
        await p.goto("http://127.0.0.1:" + srv.address().port + "/");
        const bar = p.locator("#retryBar"), button = p.locator("#retryNow");
        await p.waitForTimeout(1500);
        assert.equal(await bar.isVisible(), false);
        await bar.waitFor({ timeout: 13000 });
        if (!modern) {
          assert.match(await bar.innerText(), /máy sẽ tự thử lại/);
          assert.equal(await button.isVisible(), false);
          continue;
        }
        assert.match(await bar.innerText(), /1 cuộc đang chờ gửi/);
        assert(await button.isEnabled());
        await p.evaluate(() => Object.assign(jobs[0], { reason: "BUSY", failedAt: 1 }));
        await bar.getByText(/Máy chủ bận/).waitFor();
        for (const width of [1280, 420]) {
          await p.setViewportSize({ width, height: 800 });
          for (const colorScheme of ["light", "dark"]) {
            await p.emulateMedia({ colorScheme });
            await p.waitForFunction((d) => document.documentElement.classList.contains("night") === d, colorScheme === "dark");
            await p.evaluate(() => document.fonts.ready);
            const box = await button.boundingBox();
            assert(box.height >= 44 && box.x + box.width <= width);
            await p.screenshot({ path: "web/docs-screens/retry-" + width + "-" + colorScheme + ".png" });
          }
        }
        await p.click('[data-page="library"]');
        await p.locator("#cards").getByText(/Máy chủ bận/).waitFor();
        await button.click();
        assert.deepEqual(await p.evaluate(() => calls), [{cmd: "retry"}]);
        assert(await button.isDisabled());
        assert.equal(await button.innerText(), "Đang gửi…");
        await p.evaluate(() => Object.assign(jobs[0], { reason: "DENIED", failedAt: 2 }));
        await bar.getByText(/Sai mã/).waitFor();
        assert(await button.isEnabled());
        await p.setViewportSize({ width: 300, height: 230 });
        await bar.waitFor({ state: "hidden" });
        await p.setViewportSize({ width: 420, height: 800 });
        await bar.waitFor();
        await p.evaluate(() => jobs.length = 0);
        await bar.waitFor({ state: "hidden" });
      }
      assert.deepEqual(errors, []);
      console.log("Android retry smoke OK");
    } catch (error) {
      console.error(error);
      process.exitCode = 1;
    } finally {
      await b?.close();
      srv.close();
    }
  });
