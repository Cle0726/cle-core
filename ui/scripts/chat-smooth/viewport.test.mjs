import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { measureStreamingBlocks } from "../../src/pages/chat/streaming-blocks.ts";

const css = readFileSync(new URL("../../src/styles/chat/text.css", import.meta.url), "utf8");
test("流式块的屏外跳过只在显式开启时生效，重新滚回后像素和高度不变", async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.platform === "win32"
        ? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
        : "/usr/bin/google-chrome",
    args: ["--headless=new", "--enable-gpu"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 850, height: 600 } });
    await page.route("**/*", (route) => route.abort());
    const block =
      '<p>多行中文文本和 <strong>加粗</strong>、<code>code</code>。</p><ul><li>第一行</li><li>第二行</li></ul><table><thead><tr><th>名称</th><th>值</th></tr></thead><tbody><tr><td>耗时</td><td>15</td></tr></tbody></table><div class="code-block-wrapper"><button>复制</button><pre><code>const answer = 42;</code></pre></div>';
    await page.setContent(
      "<!doctype html><style>" +
        css +
        '</style><div class="chat-bubble"><div class="chat-text"><p>历史不变</p></div></div><div class="chat-bubble streaming"><div class="chat-text">' +
        block.repeat(40) +
        "</div></div>",
    );
    const mode = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("p"))
          .slice(0, 2)
          .map((e) => getComputedStyle(e).contentVisibility),
      );
    assert.deepEqual(await mode(), ["visible", "visible"]);
    const shot = async () => {
      await page.evaluate(async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      return PNG.sync.read(await page.screenshot()).data;
    };
    const before = await shot();
    const height = await page.evaluate(() => document.body.scrollHeight);
    await page.evaluate(() =>
      document.documentElement.setAttribute("data-cle-stream-viewport", ""),
    );
    const sync = () =>
      page.evaluate(
        "(" +
          measureStreamingBlocks.toString() +
          ")(document.body,{top:0,bottom:innerHeight},1200)",
      );
    await sync();
    assert.deepEqual(await mode(), ["visible", "visible"]);
    assert.ok((await page.locator("[data-cle-measured]").count()) > 0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sync();
    await shot();
    assert.deepEqual(await mode(), ["visible", "auto"]);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sync();
    const after = await shot();
    let changed = 0;
    for (let i = 0; i < before.length; i += 4)
      if (before.readUInt32LE(i) !== after.readUInt32LE(i)) changed++;
    console.log("变化像素", changed, "总像素", before.length / 4);
    assert.ok(changed <= (before.length / 4) * 0.001);
    await page.evaluate(() => document.querySelector(".streaming").classList.remove("streaming"));
    assert.deepEqual(await mode(), ["visible", "visible"]);
    assert.equal(await page.evaluate(() => document.body.scrollHeight), height);
  } finally {
    await browser.close();
  }
});
