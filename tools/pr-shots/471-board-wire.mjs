#!/usr/bin/env node
// W-B-WIRE: the 总谱 detail cards (节目单 / 等你 / 小节·改谱 / 调音·记忆·排练)
// and board controls mounted in the live three-column <metre-live-layout>
// shell, day and night at 1440.
//
// Scenario mode cannot show this: `mw-split-board` renders its third column
// through `renderFullShellSummaryPane`, never through metre-app's live
// `renderScoreSlot()`. So this opens the live page (no gateway, no token),
// mounts a fresh <metre-app> with a deterministic board snapshot (so the
// bootstrap's own repaints cannot overwrite it), and opens the score pane the
// way <metre-topbar> does. Fixture data only; no accounts or credentials.
//
// Usage: node tools/pr-shots/471-board-wire.mjs --out <dir>

import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });

const usage = { inputTokens: 1200, outputTokens: 800, totalTokens: 2000, points: 3 };
const voice = (threadId, title, extra = {}) => ({
  threadId,
  parentThreadId: "t-main",
  title,
  model: "示例模型",
  external: false,
  provider: null,
  mark: "run",
  status: null,
  doing: true,
  startedAt: 1_700_000_000_000,
  endedAt: null,
  requestAt: null,
  usage,
  ...extra,
});
const snapshot = {
  generatedAt: 1_700_000_060_000,
  voices: [voice("t-a", "整理接口"), voice("t-b", "补单测", { doing: false })],
  plan: [
    { id: "s1", text: "读懂旧注入", state: "completed" },
    { id: "s2", text: "接上快照数据", state: "in_progress" },
    { id: "s3", text: "截图验收", state: "pending" },
  ],
  pending: [
    {
      id: "p1",
      threadId: "t-b",
      source: "user_question",
      summary: "要不要同时改契约表？",
      createdAt: 1_700_000_030_000,
    },
  ],
  changes: [{ threadId: "t-a", path: "src/main.ts", added: 78, removed: 0, at: 1_700_000_040_000 }],
  measures: [
    {
      id: "m1",
      sequence: 1,
      threadId: "t-a",
      kind: "tool",
      label: "读取文件",
      at: 1_700_000_020_000,
    },
  ],
  errors: [],
  usage,
  rawCount: 4,
  lastSequence: 1,
};

const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  browser = await chromium.launch({ headless: true });
  for (const theme of ["day", "night"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    await page.addInitScript((mode) => {
      try {
        localStorage.setItem("pk.metre.theme.mode", mode);
      } catch {}
    }, theme);
    await page.goto(`http://127.0.0.1:${address.port}/metre/`);
    await page.evaluate(async (boardSnapshot) => {
      await customElements.whenDefined("metre-app");
      document.querySelectorAll("metre-app").forEach((node) => node.remove());
      const app = document.createElement("metre-app");
      app.model = { sessions: [], connection: "connected", selectedKey: "t-a", boardSnapshot };
      document.body.appendChild(app);
      await app.updateComplete;
      app.shadowRoot.querySelector("metre-topbar").dispatchEvent(
        new CustomEvent("metre-topbar-pane-select", {
          detail: { mode: "score" },
          bubbles: true,
          composed: true,
        }),
      );
      await app.updateComplete;
    }, snapshot);
    // Each card renders its own shadow root; wait until the last one is painted.
    await page.waitForFunction(() => {
      const app = document.querySelector("metre-app");
      const card = app?.shadowRoot?.querySelector("metre-tuning-rehearsal-card");
      return Boolean(card?.shadowRoot?.textContent?.includes("调音"));
    });
    await page.screenshot({
      path: resolve(out, `471-board-wire-1440-${theme}.png`),
      fullPage: true,
    });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
