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
      const assert = require("node:assert/strict");
      const size = (width, height) => p.setViewportSize({ width, height });
      const shot = async (name) => {
        await p.waitForTimeout(250);
        if (!process.argv.includes("--no-shots"))
          await p.screenshot({ path: "web/docs-screens/" + name + ".png" });
      };
      p.setDefaultTimeout(12000);
      if (process.argv.includes("--recover")) {
        const session = {
          sessionId: "check",
          type: "upload",
          base: "20261215 Họp nhóm",
          status: "uploading",
        };
        let submissions = 0,
          reads = 0;
        await p.route("https://script.google.com/**", async (route) => {
          const body = JSON.parse(route.request().postData());
          let reply = {};
          if (body.action === "listSessions")
            reply = { sessions: [{ ...session, audio: "drive" }] };
          if (body.action === "getSessionStatus") {
            reads++;
            reply = session;
          }
          if (body.action === "finalizeSession") {
            assert.equal(body.fileId, "drive");
            submissions++;
            session.status = "pending";
            reply = session;
          }
          await route.fulfill({ json: { ...reply, ok: true } });
        });
        await p.evaluate(() => {
          localStorage.backend = [
            "https://script.google.com",
            "macros",
            "s",
            "mock",
            "exec",
          ].join("/");
          localStorage.code = "mock";
        });
        await p.goto(url);
        await p.click("[data-page=library]");
        await p.getByText("Soniox đang xử lý").waitFor();
        assert.ok(reads);
        assert.equal(submissions, 1);
        session.standard = "txt";
        session.status = "completed";
        await p.reload();
        await p.click("[data-page=library]");
        await p.getByText("Mở bản chép chuẩn").waitFor();
        assert.equal(submissions, 1);
        console.log("recovery OK");
        return;
      }
      if (process.argv.includes("--m4a")) {
        const { sample, name } = require("./m4a.cjs");
        for (const known of [true, false]) {
          await p.click("[data-page=library]");
          await p.setInputFiles("#source", {
            name,
            mimeType: "audio/x-m4a",
            buffer: known ? sample() : sample().subarray(0, 28),
          });
          await p.waitForSelector("#process:enabled", { timeout: 8000 });
          assert.equal(await p.inputValue("#meetingName"), "X. Quảng Chính");
          const info = await p.textContent("#fileInfo");
          console.log(info);
          assert.match(info, known ? /15,5 MB .*32:34/ : /Không rõ thời lượng/);
          await p.click("#process");
          await p
            .locator("#cards")
            .getByText("Xong", { exact: true })
            .last()
            .waitFor();
          await p.waitForSelector("#pick:enabled");
          await p.reload();
        }
        return;
      }
      if (process.argv.includes("--upload")) {
        await p.setViewportSize({ width: 840, height: 560 });
        await p.click("[data-page=library]");
        const buffer = Buffer.alloc(44 + 32000 * 65);
        for (const [pos, value] of [
          [0, "RIFF"],
          [8, "WAVEfmt "],
          [36, "data"],
        ])
          buffer.write(value, pos);
        for (const [pos, value] of [
          [4, buffer.length - 8],
          [16, 16],
          [20, 65537],
          [24, 16000],
          [28, 32000],
          [32, 1048578],
          [40, buffer.length - 44],
        ])
          buffer.writeUInt32LE(value, pos);
        const select = (buffer) =>
          p.setInputFiles("#source", {
            name: "Kế hoạch tháng tới.wav",
            mimeType: "audio/wav",
            buffer,
          });
        if (process.argv.includes("--compress")) {
          await p.evaluate(
            (header) => {
              const bytes = new Uint8Array(44 + 48000 * 4 * 260);
              bytes.set(header);
              const view = new DataView(bytes.buffer);
              for (const [i, n] of [
                [4, bytes.length - 8],
                [20, 131073],
                [24, 48000],
                [28, 192000],
                [32, 1048580],
                [40, bytes.length - 44],
              ])
                view.setUint32(i, n, true);
              const samples = new Int16Array(bytes.buffer, 44);
              for (let i = 0; i < samples.length; i++)
                samples[i] = 8000 * Math.sin(i * 0.03);
              const dt = new DataTransfer();
              dt.items.add(
                new File([bytes], "Họp kế hoạch.wav", { type: "audio/wav" }),
              );
              const input = document.querySelector("#source");
              input.files = dt.files;
              input.dispatchEvent(new Event("change"));
            },
            Array.from(buffer.subarray(0, 44)),
          );
          await p.waitForSelector("#process:enabled");
          assert.match(await p.textContent("#estimate"), /Sẽ nén từ/);
          await shot("tai-tep-nen");
          await p.click("#process");
          await p.waitForSelector("#compression");
          await p.waitForSelector("#pick:enabled", { timeout: 90000 });
          console.log(await p.textContent("#cards"));
          await p
            .locator("#cards")
            .getByText("Xong", { exact: true })
            .waitFor();
          return;
        }
        await select(Buffer.alloc(128));
        await p.waitForSelector("#importError:not(:empty)");
        await p.click("#cancelImport");
        await select(buffer);
        await p.waitForSelector("#process:enabled");
        await shot("tai-tep-hop-thoai");
        await p.click("#process");
        await p
          .locator("#transfer")
          .getByText(/Đang nén/)
          .waitFor();
        await p.locator("#transfer button").last().click();
        const cards = p.locator("#cards");
        await cards.getByText("Đang tải lên 45%").waitFor();
        await cards.getByText("Đang gửi Soniox").waitFor();
        await cards.getByText("Soniox đang xử lý").waitFor();
        await select(buffer);
        await p.fill("#meetingName", "Họp nhóm dự án");
        await p.click("#process");
        await p.locator("#transfer button").last().click();
        await cards.getByText("Đang tải lên 45%").waitFor();
        assert.equal(await cards.getByText("Soniox đang xử lý").count(), 1);
        await p.screenshot({ path: "web/docs-screens/tien-do.png" });
        await cards.getByText("Xong", { exact: true }).nth(1).waitFor();
        console.log("mock upload OK");
        return;
      }
      if (process.argv.includes("--repeat")) {
        const record = async () => {
          await p.click("#start");
          await p.waitForSelector("#newMeeting", { state: "hidden" });
          await p.waitForSelector("#feed .row");
          await p.click("#stop");
          await p.click("#save");
          await p.waitForSelector("#start:enabled");
          assert.equal(await p.inputValue("#title"), "");
          assert.match(
            await p.getAttribute("#title", "placeholder"),
            /^Cuộc họp [0-9]{2}:[0-9]{2}$/,
          );
          assert.equal(await p.innerText("#clock"), "00:00:00");
          assert.equal(await p.innerText("#feed"), "");
          assert.equal(await p.innerText("#status"), "Sẵn sàng");
        };
        await p.fill("#title", "Test meeting");
        await record();
        await p.fill("#title", "Test meeting");
        await record();
        await shot("phien-moi");
        const live = await p.evaluate(async () => {
          const { io, chunks } = await import("./store.mjs");
          const { transcript } = await import("./core.mjs");
          const sessions = await io("sessions", "getAll");
          const second = sessions.find((s) =>
            s.base.endsWith("Test meeting - 2"),
          );
          return transcript(
            second,
            (await chunks("tokens", second.id)).flat(),
            true,
          );
        });
        assert.match(live, /Speaker 1: Mình/);
        await p.fill("#title", "X");
        await p.click("#newMeeting");
        assert.equal(await p.inputValue("#title"), "");
        await size(320, 120);
        await p.click("#start");
        assert.match(
          await p.inputValue("#title"),
          /^Cuộc họp [0-9]{2}:[0-9]{2}$/,
        );
        await p.click("#stop");
        await p.click("#stop");
        await p.waitForSelector("#start:enabled");
        console.log("repeat OK");
        return;
      }
      if (process.argv.includes("--delete")) {
        await size(390, 844);
        await p.fill("#title", "Họp thử nghiệm");
        await p.click("#start");
        await p.waitForTimeout(1200);
        await p.click("#stop");
        await p.click("#save");
        await p.click("[data-page=library]");
        await p.waitForSelector('#cards :text("Soniox đang xử lý")');
        assert.equal(
          await p.locator(".rowMenu .danger:not([hidden])").count(),
          0,
        );
        await p.waitForSelector(".rowMenu .danger:not([hidden])", {
          state: "attached",
        });
        await p.waitForSelector(".more");
        const box = await p.locator("#cards article").boundingBox();
        const cd = await p.context().newCDPSession(p);
        const touch = (type, x) =>
          cd.send("Input.dispatchTouchEvent", {
            type,
            touchPoints: x ? [{ x, y: box.y + 70 }] : [],
          });
        await touch("touchStart", 305);
        for (let x = 290; x > 120; x -= 15) await touch("touchMove", x);
        await touch("touchEnd");
        await p.waitForSelector(".show");
        await shot("vuot-xoa");
        await p.click(".show>.rowMenu>.danger");
        await shot("xac-nhan-xoa");
        await p.click("#keep");
        await p.click(".more");
        await p.click(".show>.rowMenu>.danger");
        await p.click("#trash");
        await p.waitForSelector("#cards article", { state: "detached" });
        await p.reload();
        await p.click("[data-page=library]");
        await p.waitForSelector('#cards :text("Chưa có buổi")');
        assert.deepEqual(
          await p.evaluate(async () => {
            const { io } = await import("./store.mjs");
            return Promise.all(
              ["sessions", "tokens", "audio", "pcm"].map(
                async (k) => (await io(k, "getAll")).length,
              ),
            );
          }),
          [0, 0, 0, 0],
        );
        console.log("delete + reload OK");
        return;
      }
      await p.emulateMedia({ colorScheme: "dark" });
      await p.waitForSelector("html.night");
      await p.emulateMedia({ colorScheme: "light" });
      await p.waitForSelector("html:not(.night)");
      await size(320, 120);
      await p.waitForSelector("#start:enabled");
      assert.equal(await p.locator("button:visible").count(), 3);
      await p.click("#start");

      await p.waitForSelector(".recording");
      assert.equal(await p.locator("button:visible").count(), 3);
      assert.equal(
        await p.locator("#start").evaluate((e) => getComputedStyle(e).opacity),
        "1",
      );
      await p.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("#start")).outlineWidth ===
          "4px",
      );
      await shot("sieu-nho-ngang");
      await size(120, 320);
      await p.click("#pause");
      await p.waitForSelector(".paused");
      await shot("sieu-nho-doc");
      await p.click("#pause");
      await p.click("#stop");
      await p.waitForSelector(".armed");
      await p.waitForSelector(".armed", { state: "detached" });
      await size(480, 400);
      await shot("vua");
      await size(1100, 900);
      await p.click("#dark");
      await p.waitForTimeout(4100);
      assert.equal(
        await p.locator("#black").evaluate((e) => getComputedStyle(e).color),
        "rgba(0, 0, 0, 0)",
      );
      await p.keyboard.press("Escape");
      await p.waitForSelector("#black", { state: "hidden" });
      await p.click("#dark");
      await p.goBack();
      await p.waitForSelector("#black", { state: "hidden" });
      await p.waitForSelector('#clock:text("00:00:24")', { timeout: 30000 });
      await shot("to-sang");
      await p.click("[data-page=settings]");
      await p.selectOption("#theme", "dark");
      await p.click("[data-page=record]");
      await shot("to-toi");
      await p.click("#stop");
      await shot("hop-thoai-dung");
      await p.click("#cancel");

      const t = await p.innerText("#feed");
      console.log(t);
      if (!["Người 1", "Người 2"].every((x) => t.includes(x)))
        throw Error("mock");
      if (t.includes("Nối lại") || !(await p.locator(".row .marker").count()))
        throw Error("marker");

      await p.click("#stop");
      await p.click("#save");
      await p.click("[data-page=library]");
      await p.waitForSelector('#cards :text("Đang xử lý")', { timeout: 5000 });

      await p
        .locator("#cards")
        .getByText("Mở bản chép", { exact: true })
        .first()
        .click();
      await p.waitForSelector("#reader");
      if (!(await p.innerText("pre")).includes("--- Nối lại lúc"))
        throw Error("TXT");
      await p.click("#close");
      await p.setViewportSize({ width: 390, height: 844 });
      console.log("width", await p.evaluate(() => document.body.scrollWidth));
      await p.context().setOffline(true);
      await p.reload();
      await p.waitForSelector("#title");
      await p.waitForSelector("html.night");
      await size(320, 120);
      await p.click("#start");
      await p.click("#stop");
      await p.click("#stop");
      await p.waitForSelector("#start:enabled");
      console.log("offline OK");
    } catch (e) {
      console.error(e);
      process.exitCode = 1;
    } finally {
      await b?.close();
      srv.close();
    }
  });
