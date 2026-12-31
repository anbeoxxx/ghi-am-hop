const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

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
    for (const canCut of [undefined, true]) {
      const page = await browser.newPage({ serviceWorkers: "block" });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(5000);
      const url = "http://127.0.0.1:" + server.address().port + "/";
      await page.route("**/*", route =>
        route.request().url().startsWith(url) ? route.continue() : route.abort());
      await page.addInitScript(canCut => {
        let id = "first";
        window.cuts = 0;
        window.AndroidAudio = {
          postMessage(raw) {
            const q = JSON.parse(raw);
            let result = {};
            if (q.cmd === "settings") result = { canCut };
            if (q.cmd === "transfers") result = { jobs: [] };
            if (q.cmd === "cut") {
              if (q.id !== id || !q.newId || !q.startedAt || !q.title) throw Error("cut");
              window.cuts++;
              id = q.newId;
              result = { paused: true, durationMs: 5000 };
            }
            if (q.cmd === "read") result = {
              id, active: true, paused: true, durationMs: 0, title: "Meeting",
              startedAt: new Date().toISOString(), offset: 1, status: "OK",
              tokens: q.offset ? [] : [{ text: id === "first" ? "OLD" : "NEW",
                is_final: true, speaker: "1", start_ms: 0, end_ms: 100 }]
            };
            setTimeout(() => this.onmessage({ data: JSON.stringify(result) }), 10);
          }
        };
      }, canCut);
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector("#feed").innerText.includes("OLD"));
      assert.equal(await page.isVisible("#cut"), !!canCut);
      if (canCut) {
        await page.click("#cut");
        await page.click("#cancelCut");
        assert.equal(await page.evaluate(() => window.cuts), 0);
        for (let i = 1; i <= 2; i++) {
          await page.click("#cut");
          await page.click("#confirmCut");
          await page.waitForFunction(i => window.cuts === i &&
            document.querySelector("#feed").innerText.includes("NEW"), i);
          assert.doesNotMatch(await page.innerText("#feed"), /OLD/);
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("Android cut OK");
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
