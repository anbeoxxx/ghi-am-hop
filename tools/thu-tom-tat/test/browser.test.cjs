// node --test tools/thu-tom-tat/test/browser.test.cjs (Chrome + playwright-core)
const test = require("node:test"),
  assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
test("Thử tóm tắt qua file://", async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => errors.push(m.text()));
  await page.route("https://**", (r) => {
    errors.push("Unexpected network");
    return r.abort();
  });
  await page.addInitScript(() => {
    window.fetch = async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, headers: opts.headers, method: opts.method, body });
      const {
        code = 200,
        reason = "end_turn",
        list = [],
        text,
        message,
        usage = { input_tokens: 100, output_tokens: 10 },
      } = queue.shift() || {};
      return new Response(
        JSON.stringify({
          usage,
          error: { message },
          stop_reason: reason,
          content: [
            { type: "thinking" },
            { type: "text", text: text ?? JSON.stringify({ thay_doi: list }) },
          ],
        }),
        { status: code, headers: { "retry-after": "0" } },
      );
    };
  });
  await page.goto(pathToFileURL(require.resolve("../index.html")).href);
  const key = crypto.randomUUID();
  await page.fill("#key", key);
  const row = (lenh, id = "", noi_dung = "mẫu", muc = "y_chinh") => ({
    lenh,
    id,
    noi_dung,
    muc,
    nguoi: "",
    han: "",
    moc: "",
  });
  async function run(raw, queue, mode = "short", limit = "0.30") {
    await page.setInputFiles("#file", {
      name: "sample.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(raw),
    });
    await page.evaluate((q) => {
      window.calls = [];
      window.queue = q;
    }, queue);
    await page.fill("#limit", limit);
    await page.click("#" + mode);
    await page.waitForFunction(() => !document.querySelector("#save").disabled);
    return page.evaluate(() => ({ calls, result }));
  }
  const raw =
    "Tên cuộc họp\n[0:00] Speaker 1: A\nnối\n[0:59] Speaker 2: B\n[1:00] Speaker 1: C\n[3:01] Speaker 2: D";
  await t.test(
    "Cắt đoạn, hợp đồng, thinking, 429, thêm sửa xóa, sai ID",
    async () => {
      const { calls, result: r } = await run(raw, [
        { code: 429 },
        { list: [row("them")] },
        {
          list: [
            row("sua", "y1", "đổi"),
            row("xoa", "y1", "", "con_mo"),
            row("xoa", "y99"),
          ],
        },
        { list: [row("xoa", "y1"), row("them", "", "<img>")] },
      ]);
      assert.equal(calls.length, 4);
      assert.equal(r.tung_doan[1].loi.length, 2);
      assert.equal(r.tung_doan[1].bang.y_chinh[0].noi_dung, "đổi");
      assert.deepEqual(
        r.bang_cuoi.y_chinh.map((x) => x.id),
        ["y2"],
      );
      assert.equal(await page.locator("img").count(), 0);
      const { url, method, headers, body: b } = calls[0];
      assert.equal(url, "https://api.anthropic.com/v1/messages");
      assert.equal(method, "POST");
      assert.deepEqual(headers, {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        "anthropic-dangerous-direct-browser-access": "true",
      });
      assert.deepEqual(Object.keys(b).sort(), [
        "max_tokens",
        "messages",
        "model",
        "output_config",
        "system",
        "thinking",
      ]);
      assert.equal(b.model, "claude-haiku-5-5");
      assert.equal(b.max_tokens, 4000);
      assert.deepEqual(b.thinking, { type: "adaptive" });
      assert.equal(b.output_config.effort, "low");
      assert.equal(b.output_config.format.type, "json_schema");
      const s = b.output_config.format.schema,
        item = s.properties.thay_doi.items;
      for (const obj of [s, item]) {
        assert.equal(obj.additionalProperties, false);
        assert.deepEqual(obj.required, Object.keys(obj.properties));
      }
      assert.deepEqual(item.properties.muc.enum, [
        "y_chinh",
        "da_chot",
        "viec_can_lam",
        "con_mo",
      ]);
      assert.deepEqual(item.properties.lenh.enum, ["them", "sua", "xoa"]);
      assert.deepEqual(b.system, [
        {
          type: "text",
          text:
            r.prompt.prompt_cap_nhat +
            "\nDANH SÁCH TÊN\n\nMỤC ĐÍCH\n" +
            r.prompt.muc_dich,
          cache_control: { type: "ephemeral" },
        },
      ]);
      assert.deepEqual(
        b.messages.map((m) => m.role),
        ["user"],
      );
      assert.match(b.messages[0].content, /A nối\n\[0:59\].*B$/);
      assert.match(
        calls[2].body.messages[0].content,
        /NGỮ CẢNH\n\[0:00\][\s\S]+ĐOẠN MỚI\n\[1:00\]/,
      );
    },
  );
  await t.test("Chi phí, trần và dừng khi lỗi", async () => {
    assert.deepEqual(
      await page.evaluate(() =>
        [99998, 99999].map((input_tokens) =>
          cost({
            input_tokens,
            output_tokens: 3,
            cache_read_input_tokens: 1,
            cache_creation_input_tokens: 1,
          }),
        ),
      ),
      [0.010001435, 0.050007675],
    );
    const r = await run(raw, [{}], "short", "0.000015");
    assert.equal(r.calls.length, 1);
    assert.match(r.result.trang_thai, /trần/);
    for (const code of [401, 403, 400]) {
      const x = await run(raw, [{ code, message: "invalid request" }]);
      assert.equal(x.calls.length, 1);
      assert.ok(
        x.result.trang_thai.includes(
          code === 400 ? "invalid request" : String(code),
        ),
      );
    }
  });
  await t.test("Thử lại rồi gộp đoạn", async () => {
    for (const failure of [
      { reason: "max_tokens" },
      { reason: "schema_enforcement_failed" },
      { reason: "refusal" },
      { text: "!" },
    ]) {
      const x = await run(raw, [failure, failure]);
      assert.equal(x.calls.length, 4);
      assert.match(
        x.calls[2].body.messages[0].content,
        /ĐOẠN MỚI\n\[0:00\][\s\S]*\[1:00\]/,
      );
    }
  });
  await t.test("Phút dài, ngữ cảnh 5 lượt, rà lại và tải JSON", async () => {
    const lines = Array.from(
      { length: 31 },
      (_, i) => "[" + i + ":00] Speaker 1: " + i,
    );
    lines.push("[68:47] Speaker 1: cuối", "[1:08:49] Speaker 2: hết");
    const input = lines.join("\n");
    assert.equal((await run(input, [])).calls.length, 15);
    const x = await run(input, [{ list: [row("them", "", key)] }], "full");
    assert.equal(x.result.tong.doan, 32);
    const reviews = x.calls.filter((c) => c.body.max_tokens === 16000);
    assert.equal(reviews.length, 4);
    assert.ok(
      reviews.every(
        (c) =>
          c.body.output_config.effort === "medium" &&
          c.body.system[0].text.startsWith(x.result.prompt.prompt_ra_lai),
      ),
    );
    assert.match(
      reviews.at(-1).body.messages[0].content,
      /\[0:00\][\s\S]*\[68:47\][\s\S]*\[1:08:49\]/,
    );
    assert.match(x.calls[9].body.messages[0].content, /NGỮ CẢNH\n\[4:00\]/);
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#save"),
    ]);
    assert.match(
      file.suggestedFilename(),
      /^\d{8}-\d{4} Ket qua thu tom tat.json$/,
    );
    const json = fs.readFileSync(await file.path(), "utf8");
    assert.ok(!json.includes(key));
    assert.deepEqual(JSON.parse(json), x.result);
    assert.deepEqual(
      await page.evaluate(async () => [
        localStorage.length,
        sessionStorage.length,
        (await indexedDB.databases()).length,
      ]),
      [0, 0, 0],
    );
  });
  await t.test("Dừng khi đang gọi và cho tải kết quả", async () => {
    await page.evaluate(() => {
      window.fetch = (_, { signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
    });
    await page.click("#short");
    await page.click("#stop");
    await page.waitForSelector("#save:enabled");
    assert.equal(await page.textContent("#status"), "Đã dừng");
  });
  assert.deepEqual(errors, []);
});
