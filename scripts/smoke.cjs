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
      b = await chromium.launch({
        channel: "chrome",
        args: [
          "--use-fake-device-for-media-stream",
          "--use-fake-ui-for-media-stream",
        ],
      });
      const p = await b.newPage({ viewport: { width: 1100, height: 900 } });
      p.on("pageerror", (e) => console.error(e));
      p.on("console", (m) => console.log(m.text().slice(0, 90)));
      const url = "http://127.0.0.1:" + srv.address().port + "/";
      await p.goto(url + "?mock=1");
      await p.fill("#title", "Kế hoạch tuần tới");
      await p.click("#start");
      await p.waitForSelector('#clock:text("00:00:30")', { timeout: 36000 });
      const t = await p.innerText("#feed");
      console.log(t);
      if (!["Speaker 1", "Speaker 2", "Nối lại"].every((x) => t.includes(x)))
        throw Error("mock");
      await p.screenshot({ path: "web/docs-screens/ghi.png" });
      await p.click("#stop");
      await p.waitForSelector('#cards :text("Đang xử lý")', { timeout: 5000 });
      await p.screenshot({ path: "web/docs-screens/danh-sach.png" });
      await p.getByText("Xem bản live").click();
      await p.waitForSelector("dialog[open]");
      if (!(await p.innerText("pre")).includes("Speaker 2")) throw Error("TXT");
      await p.click("#close");
      await p.setViewportSize({ width: 390, height: 844 });
      console.log("width", await p.evaluate(() => document.body.scrollWidth));
      await p.context().setOffline(true);
      await p.reload();
      await p.waitForSelector("#title");
      console.log("offline OK");
    } catch (e) {
      console.error(e);
      process.exitCode = 1;
    } finally {
      await b?.close();
      srv.close();
    }
  });
