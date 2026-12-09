// Run with: node --import tsx tools/pr-shots/k6-tool-images.mjs --out shots
// K6: tool image strip migrated from laolao-tool-images.js into cle-core
// (ui/src/pages/chat/tool-images-boot.ts). The installed Pinkie bundle still
// ships the legacy injection, so laolao-tool-images.js / .css are stubbed
// (200, empty body) before navigation; every shot asserts the native
// accessor owns window.Pinkie.toolImages and the legacy global is absent.
//
// Coordinator 12-08 05:21 (#522@131b193b): (1) the folded line read 「看了 2 张图片 from 截图 2.png」.
// The English "from" is the kernel's read summary (src/agents/tool-display-common.ts), which the
// stage's folded line falls back to when it has no live-run args record (history-only mock). The
// prepare step seeds the record a live run writes (laolao:cle-tool-args:v1), and setup asserts no
// English "from" on the folded line. (2) The missing-image tile is one line and as wide as its
// text (tool-images.css); setup asserts it neither overflows nor overlaps its neighbours.
import assert from "node:assert/strict";
import { captureShots } from "./lib.mjs";

if ((process.env.SHOTS_MODE || "pinkie") !== "pinkie") {
  throw new Error("k6-tool-images.mjs needs SHOTS_MODE=pinkie");
}

const svg = (fill, label) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${fill}"/><text x="40" y="48" font-size="22" text-anchor="middle" fill="#fff">${label}</text></svg>`,
  )}`;

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const read = (id, path) => ({ type: "toolCall", id, name: "read", arguments: { path } });
const result = (id, text, ts) => ({
  role: "toolResult",
  toolCallId: id,
  toolName: "read",
  content: text,
  timestamp: ts,
});
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "看看这几张截图，哪里不对？" }],
      timestamp: now - 6000,
    },
    {
      role: "assistant",
      content: [
        { type: "text", text: "我先看一下截图。" },
        read("read-a", "截图 1.png"),
        read("read-b", "截图 2.png"),
      ],
      stopReason: "toolUse",
      timestamp: now - 5000,
    },
    result("read-a", "[image]", now - 4500),
    result("read-b", "[image]", now - 4000),
    {
      role: "assistant",
      model: "gpt-5.5",
      provider: "openai",
      content: [{ type: "text", text: "第二张里按钮被裁掉了一半，其余正常。" }],
      stopReason: "stop",
      timestamp: now - 3000,
    },
  ],
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "exec.approval.list": { approvals: [] },
    "plugin.approval.list": { approvals: [] },
    "pinkie.toolTrace.list": {
      calls: {
        "read-a": {
          images: [
            { name: "截图 1.png", url: svg("#4f7cff", "1") },
            { name: "截图 1b.png", url: svg("#2fb47c", "1b") },
            { name: "旧图.png", url: svg("#999", "x"), exists: false },
          ],
        },
        "read-b": {
          images: [
            { name: "截图 2.png", url: svg("#e0663a", "2") },
            { name: "截图 3.png", url: svg("#8a5cf6", "3") },
            { name: "截图 4.png", url: svg("#d4a017", "4") },
            { name: "截图 5.png", url: svg("#3aa6c4", "5") },
            { name: "截图 6.png", url: svg("#c43a7a", "6") },
          ],
        },
      },
    },
  },
};

async function stubLegacyInjection({ page }) {
  await page.route("**/laolao-tool-images.js*", (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: "" }),
  );
  await page.route("**/laolao-tool-images.css*", (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
  // What a live run records at tool start (laolao-cle-stage.js ARGS): the step's own args text.
  await page.addInitScript(
    (records) => {
      const at = Date.now();
      const args = {};
      for (const [id, t] of records) {
        args[id] = { k: "view", t, m: true, n: "read", at };
      }
      localStorage.setItem("laolao:cle-tool-args:v1", JSON.stringify(args));
    },
    [
      ["read-a", "截图 1.png"],
      ["read-b", "截图 2.png"],
    ],
  );
}

await captureShots({
  name: "k6-tool-images",
  route: "chat",
  scenario,
  prepare: stubLegacyInjection,
  setup: async ({ page, gateway }) => {
    await page.locator(".chat-group.assistant .chat-text").first().waitFor({ timeout: 30_000 });
    await page.locator("#laolao-session-manager").waitFor({ timeout: 30_000 });
    await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
    const bridge = await page.evaluate(
      (name) => ({
        accessor: typeof Object.getOwnPropertyDescriptor(window.Pinkie ?? {}, "toolImages")?.get,
        legacy: typeof Object.getOwnPropertyDescriptor(window, name)?.get,
        same: window[name] === window.Pinkie?.toolImages,
        traces: typeof window[name]?.traces,
      }),
      "__pinkieToolImages",
    );
    assert.equal(bridge.accessor, "function", "native accessor must own Pinkie.toolImages");
    // laolao-tool-images.js is stubbed, so the native boot publishes the injection's
    // name too (accessor, not the injection's plain assignment) for cle-stage.
    assert.equal(bridge.legacy, "function", "native accessor must own __pinkieToolImages");
    assert.equal(
      bridge.same,
      true,
      "__pinkieToolImages must be the same bridge as Pinkie.toolImages",
    );
    assert.equal(bridge.traces, "object", "__pinkieToolImages.traces must be readable");
    await gateway.waitForRequest("pinkie.toolTrace.list");
    // Paint again now that the process rows exist (the boot also polls every 1.5s).
    await page.evaluate(() => window.Pinkie.toolImages.refresh());
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".pinkie-tool-thumbs")].some(
          (strip) => strip.getClientRects().length > 0,
        ),
      undefined,
      { timeout: 30_000 },
    );
    const strips = await page.evaluate(() =>
      [...document.querySelectorAll(".pinkie-tool-thumbs")].map((strip) => ({
        thumbs: strip.querySelectorAll(".pinkie-tool-thumb").length,
        gone: strip.querySelectorAll(".pinkie-tool-thumb.is-gone").length,
        more: strip.querySelector(".pinkie-tool-thumbs__more")?.textContent ?? "",
        name: strip.querySelector(".pinkie-tool-thumbs__name")?.textContent ?? "",
      })),
    );
    assert.ok(strips.length >= 1, JSON.stringify(strips));
    for (const strip of strips) {
      assert.ok(strip.thumbs >= 1 && strip.thumbs <= 4, JSON.stringify(strip));
    }
    assert.ok(
      strips.some((strip) => strip.more !== "" && strip.name !== ""),
      `expected a +N strip with a file name: ${JSON.stringify(strips)}`,
    );
    await page.locator(".pinkie-tool-thumbs:visible").first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const layout = await page.evaluate(() => {
      const visible = (el) => el.getClientRects().length > 0;
      const folded = [...document.querySelectorAll(".pinkie-process .cle-run:not(.cle-plan)")]
        .filter(visible)
        .map((b) => (b.textContent ?? "").replace(/\s+/g, " ").trim());
      const gone = [...document.querySelectorAll(".pinkie-tool-thumb.is-gone")]
        .filter(visible)
        .map((cell) => {
          const r = cell.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(cell);
          const lines = new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
          const overlaps = [...cell.parentElement.children]
            .filter((sib) => sib !== cell && visible(sib))
            .filter((sib) => {
              const s = sib.getBoundingClientRect();
              const w = Math.min(r.right, s.right) - Math.max(r.left, s.left);
              const h = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
              return w > 0.5 && h > 0.5;
            })
            .map((sib) => sib.className || sib.tagName);
          return {
            text: cell.textContent,
            width: Math.round(r.width),
            lines,
            overflowX: cell.scrollWidth > cell.clientWidth + 1,
            overflowY: cell.scrollHeight > cell.clientHeight + 1,
            overlaps,
          };
        });
      return { folded, gone };
    });
    console.log(`k6-tool-images layout: ${JSON.stringify(layout)}`);
    assert.ok(layout.folded.length >= 1, JSON.stringify(layout));
    for (const line of layout.folded) {
      assert.doesNotMatch(line, /\bfrom\b/i, `folded line must not carry English "from": ${line}`);
    }
    assert.ok(
      layout.gone.length >= 1,
      `expected a visible missing-image tile: ${JSON.stringify(layout)}`,
    );
    for (const cell of layout.gone) {
      assert.equal(
        cell.lines,
        1,
        `missing-image text must stay on one line: ${JSON.stringify(cell)}`,
      );
      assert.equal(cell.overflowX || cell.overflowY, false, JSON.stringify(cell));
      assert.deepEqual(cell.overlaps, [], `missing-image tile overlaps: ${JSON.stringify(cell)}`);
    }
  },
});
