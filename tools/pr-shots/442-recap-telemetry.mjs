// PR #442 screenshots: live metre-web homepage recap bar and per-session telemetry
// bar, wired to an isolated loopback gateway stub. Usage:
//   node --import tsx tools/pr-shots/442-recap-telemetry.mjs --out shots
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const mainBaseline = "f44bb1876cd834af663026ba9ee8add91c1959b1";
const productHead = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: repoRoot,
  encoding: "utf8",
}).trim();
if (productHead !== mainBaseline) {
  throw new Error(`Expected exact main baseline ${mainBaseline}, got ${productHead}`);
}
console.log(`Capturing PR #442's unchanged live-gateway fixture against main@${productHead}`);

function parseOut(argv) {
  const idx = argv.indexOf("--out");
  if (idx !== -1 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return "pr-shots";
}

const out = path.resolve(parseOut(process.argv.slice(2)));
mkdirSync(out, { recursive: true });

const metreWebDir = path.join(repoRoot, "apps", "metre-web");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: metreWebDir,
    stdio: "inherit",
  },
);

const distDir = path.join(repoRoot, "dist", "metre-web");
if (!existsSync(path.join(distDir, "index.html"))) {
  throw new Error(`metre-web build did not produce ${path.join(distDir, "index.html")}`);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const FIXTURES = {
  connect: { protocol: 3, server: { version: "pr442-shots" } },
  "sessions.list": {
    sessions: [
      {
        key: "agent:main:demo-1",
        label: "主对话",
        updatedAt: 1765000000000,
        lastMessagePreview: "本周这个会话共输入 28000 token、输出 12500 token，缓存命中 8000。",
      },
      {
        key: "agent:main:demo-2",
        label: "排练记录",
        updatedAt: 1764990000000,
        lastMessagePreview: "第二段的节拍再放慢一点，我们明天接着排。",
      },
    ],
  },
  "sessions.usage": {
    totals: {
      input: 42000,
      output: 18500,
      cacheRead: 12000,
      cacheWrite: 3000,
      costUsd: 0.42,
      turnCount: 14,
    },
    sessions: [
      {
        key: "agent:main:demo-1",
        input: 28000,
        output: 12500,
        cacheRead: 8000,
        cacheWrite: 2000,
        costUsd: 0.28,
        turnCount: 9,
      },
      {
        key: "agent:main:demo-2",
        input: 14000,
        output: 6000,
        cacheRead: 4000,
        cacheWrite: 1000,
        costUsd: 0.14,
        turnCount: 5,
      },
    ],
    context: { used: 38400, limit: 128000 },
    latency: { sampleCount: 14, avgFirstTokenMs: 420, avgTotalMs: 1850, p95TotalMs: 3100 },
  },
  "pinkie.guard.metreStatus": { locked: false },
  "pinkie.guard.status": { locked: false },
  "metre.board.snapshot": {
    voices: [],
    pending: [],
    counts: { voices: 0, pending: 0 },
    phase: "idle",
    lastSequence: 0,
  },
  "metre.board.pendingCount": { count: 0 },
  "metre.board.externalVoices": { voices: [] },
  "thread.pending.list": { items: [] },
  "thread.background.list": { jobs: [] },
  "agents.bridge.catalog": { providers: [] },
  "agents.bridge.listSessions": { sessions: [] },
  "exec.approvals.get": {
    path: "/mock/exec-approvals.json",
    exists: true,
    hash: "mock-hash-1",
    file: {
      version: 1,
      defaults: { security: "allowlist", ask: "on-miss" },
      agents: {},
    },
  },
  "chat.history": {
    messages: [
      {
        id: "msg-u1",
        role: "user",
        content: [{ type: "text", text: "帮我看看这个会话本周用了多少 token？" }],
        timestamp: 1765000000000 - 60000,
      },
      {
        id: "msg-a1",
        role: "assistant",
        content: [
          {
            type: "text",
            text: "本周这个会话共输入 28000 token、输出 12500 token，缓存命中 8000。",
          },
        ],
        timestamp: 1765000000000 - 30000,
      },
    ],
  },
  "thread.events.replay": { events: [], lastSequence: 0 },
};

let port = 0;

function serveStatic(urlPath, res) {
  let rel = urlPath;
  if (rel.startsWith("/metre/")) {
    rel = rel.slice("/metre/".length);
  } else if (rel.startsWith("/")) {
    rel = rel.slice(1);
  }
  if (rel === "" || rel === "metre") {
    rel = "index.html";
  }
  const filePath = path.resolve(distDir, rel);
  if (
    !filePath.startsWith(distDir + path.sep) ||
    !existsSync(filePath) ||
    !statSync(filePath).isFile()
  ) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  const type = MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  res.end(readFileSync(filePath));
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
  if (urlPath === "/metre/control-ui-config.json") {
    res.writeHead(200, { "content-type": MIME[".json"], "cache-control": "no-store" });
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
        wsUrl: `ws://127.0.0.1:${port}/ws`,
      }),
    );
    return;
  }
  serveStatic(urlPath, res);
});

// No `path` filter: main.ts resolveWebSocketUrl strips basePath and connects to `/`.
const wss = new WebSocketServer({ server });
wss.on("connection", (socket) => {
  socket.send(
    JSON.stringify({
      type: "event",
      event: "connect.challenge",
      payload: { nonce: "pr442-shot", ts: 1765000000000 },
    }),
  );
  socket.on("message", (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!frame || frame.type !== "req" || typeof frame.method !== "string") {
      return;
    }
    const payload = FIXTURES[frame.method] ?? {};
    socket.send(JSON.stringify({ type: "res", id: frame.id, ok: true, payload }));
  });
});

// <metre-recap-bar> renders only on the homepage (!selectedKey) and
// <metre-telemetry-bar> only once a session is selected, so each theme yields two shots.
const SHOTS = [
  { theme: "day", colorScheme: "light" },
  { theme: "night", colorScheme: "dark" },
];
const VIEWPORT = { width: 1440, height: 900 };
const SESSION_LABEL = "主对话";
const SESSION_KEY = "agent:main:demo-1";

async function waitForBarText(page, tag) {
  await page.waitForFunction(
    (barTag) => {
      const deepText = (node) => {
        let text = "";
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent ?? "";
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            text += deepText(child);
          }
        }
        if (node.shadowRoot) {
          text += deepText(node.shadowRoot);
        }
        return text;
      };
      const find = (root, selector) => {
        const direct = root.querySelector(selector);
        if (direct) {
          return direct;
        }
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            const hit = find(el.shadowRoot, selector);
            if (hit) {
              return hit;
            }
          }
        }
        return null;
      };
      const app = document.querySelector("metre-app");
      if (!app) {
        return false;
      }
      const scope = app.shadowRoot ?? app;
      const el = find(scope, barTag) ?? (app.shadowRoot ? find(app, barTag) : null);
      return Boolean(el && deepText(el).trim().length > 0);
    },
    tag,
    { timeout: 15000 },
  );
}

async function clickSession(page, label, key) {
  const clicked = await page.evaluate(
    ({ sessionLabel, sessionKey }) => {
      const deepText = (node) => {
        let text = "";
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            text += child.textContent ?? "";
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            text += deepText(child);
          }
        }
        if (node.shadowRoot) {
          text += deepText(node.shadowRoot);
        }
        return text;
      };
      const find = (root, selector) => {
        const direct = root.querySelector(selector);
        if (direct) {
          return direct;
        }
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            const hit = find(el.shadowRoot, selector);
            if (hit) {
              return hit;
            }
          }
        }
        return null;
      };
      const panel = find(document, "metre-sidebar-panel");
      if (!panel) {
        return false;
      }
      const candidate = `button, [role="button"], [data-session-key="${sessionKey}"]`;
      const visit = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.matches(candidate) && deepText(el).includes(sessionLabel)) {
            return el;
          }
          if (el.shadowRoot) {
            const hit = visit(el.shadowRoot);
            if (hit) {
              return hit;
            }
          }
        }
        return null;
      };
      const target = (panel.shadowRoot ? visit(panel.shadowRoot) : null) ?? visit(panel);
      if (!target) {
        return false;
      }
      target.click();
      return true;
    },
    { sessionLabel: label, sessionKey: key },
  );
  if (!clicked) {
    throw new Error(`session button "${label}" not found inside <metre-sidebar-panel>`);
  }
}

// Guards against the #445 regressions: a broken exec-approvals snapshot banner, an empty
// conversation pane on the telemetry shot, and a body background that ignores the theme.
async function assertVisualState(page, theme, { forbidEmpty = false } = {}) {
  const state = await page.evaluate(() => {
    const deepText = (node) => {
      let text = "";
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          text += child.textContent ?? "";
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          text += deepText(child);
        }
      }
      if (node.shadowRoot) {
        text += deepText(node.shadowRoot);
      }
      return text;
    };
    const app = document.querySelector("metre-app");
    return {
      hasApp: Boolean(app),
      text: app ? deepText(app) : "",
      background: getComputedStyle(document.body).backgroundColor,
    };
  });
  if (!state.hasApp) {
    throw new Error(`<metre-app> missing before ${theme} capture`);
  }
  const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/.exec(
    state.background,
  );
  if (!match) {
    throw new Error(`unparseable body background "${state.background}" on ${theme}`);
  }
  const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const alphaRaw = match[4];
  const alpha =
    alphaRaw === undefined
      ? 1
      : alphaRaw.endsWith("%")
        ? Number.parseFloat(alphaRaw) / 100
        : Number(alphaRaw);
  if (alpha === 0) {
    throw new Error(`body background is transparent ("${state.background}") on ${theme}`);
  }
  if (theme === "night" && !(r < 40 && g < 40 && b < 40)) {
    throw new Error(`night body background is not dark: ${state.background}`);
  }
  if (theme === "day" && !(r > 220 && g > 220 && b > 220)) {
    throw new Error(`day body background is not light: ${state.background}`);
  }
  if (state.text.includes("无法解析的配置快照")) {
    throw new Error(`"无法解析的配置快照" is visible on ${theme}`);
  }
  if (forbidEmpty && state.text.includes("暂无内容")) {
    throw new Error(`"暂无内容" is visible on ${theme} telemetry shot`);
  }
}

// Guards against the #442 bounce: a collapsed recap bar must show only 「展开」 (never
// 「展开」 and 「收起」 together, same rule as #598), and the bar must not sit on top of
// the empty-state METRE mark below it.
async function assertRecapLayout(page, theme) {
  const state = await page.evaluate(() => {
    const find = (root, selector) => {
      const direct = root.querySelector(selector);
      if (direct) {
        return direct;
      }
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) {
          const hit = find(el.shadowRoot, selector);
          if (hit) {
            return hit;
          }
        }
      }
      return null;
    };
    const toRect = (el) => {
      if (!el) {
        return null;
      }
      const rect = el.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const app = document.querySelector("metre-app");
    const appRoot = app?.shadowRoot ?? null;
    const recap = appRoot?.querySelector("metre-recap-bar") ?? null;
    const buttons = recap?.shadowRoot
      ? Array.from(recap.shadowRoot.querySelectorAll("button"))
          .filter((button) => {
            const rect = button.getBoundingClientRect();
            const style = getComputedStyle(button);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              style.display !== "none" &&
              style.visibility !== "hidden"
            );
          })
          .map((button) => (button.textContent ?? "").trim())
      : null;
    const homeStage = appRoot?.querySelector("metre-home-stage") ?? null;
    const mark = homeStage?.shadowRoot ? find(homeStage.shadowRoot, "metre-concert-mark") : null;
    return {
      hasRecap: Boolean(recap),
      hasRecapShadow: Boolean(recap?.shadowRoot),
      buttons,
      hasHomeStage: Boolean(homeStage),
      hasMark: Boolean(mark),
      recapRect: toRect(recap),
      markRect: toRect(mark),
    };
  });
  if (!state.hasRecap || !state.hasRecapShadow) {
    throw new Error(`<metre-recap-bar> (with shadow root) missing on ${theme} recap shot`);
  }
  const labels = state.buttons ?? [];
  if (labels.includes("展开") && labels.includes("收起")) {
    throw new Error(
      `recap bar shows both 「展开」 and 「收起」 on ${theme}: ${JSON.stringify(labels)}`,
    );
  }
  if (labels.length !== 1 || labels[0] !== "展开") {
    throw new Error(
      `recap bar visible buttons on ${theme} should be ["展开"], got ${JSON.stringify(labels)}`,
    );
  }
  if (!state.hasHomeStage || !state.hasMark) {
    throw new Error(`<metre-home-stage> / <metre-concert-mark> missing on ${theme} recap shot`);
  }
  const { recapRect, markRect } = state;
  if (!(recapRect.width > 0 && recapRect.height > 0)) {
    throw new Error(`recap bar has no size on ${theme}: ${JSON.stringify(recapRect)}`);
  }
  if (!(markRect.width > 0 && markRect.height > 0)) {
    throw new Error(`METRE mark has no size on ${theme}: ${JSON.stringify(markRect)}`);
  }
  const gap = markRect.top - recapRect.bottom;
  if (!(gap >= 20)) {
    throw new Error(
      `recap bar overlaps / crowds the METRE mark on ${theme}: gap ${gap}px (need >= 20px), ` +
        `recap ${JSON.stringify(recapRect)}, mark ${JSON.stringify(markRect)}`,
    );
  }
}

async function capture(page, pageErrors, file) {
  if (pageErrors.length > 0) {
    throw new Error(`page errors while rendering ${file}:\n${pageErrors.map(String).join("\n")}`);
  }
  await page.screenshot({ path: path.join(out, file), animations: "disabled" });
  if (pageErrors.length > 0) {
    throw new Error(`page errors while capturing ${file}:\n${pageErrors.map(String).join("\n")}`);
  }
  console.log(`wrote ${path.join(out, file)}`);
}

let browser;
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("loopback server has no address");
  }
  port = address.port;
  const url = `http://127.0.0.1:${port}/metre/`;

  browser = await chromium.launch({ headless: true });
  for (const shot of SHOTS.filter((entry) => entry.theme === "day")) {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      colorScheme: shot.colorScheme,
      locale: "zh-CN",
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error));
      await page.goto(url + "?theme=" + shot.theme, { waitUntil: "load" });
      const expectedTheme = shot.theme === "night" ? "dark" : "light";
      const actualTheme = await page.evaluate(() =>
        document.documentElement.getAttribute("data-theme"),
      );
      if (actualTheme !== expectedTheme) {
        throw new Error(
          `expected data-theme="${expectedTheme}" for ${shot.theme}, got "${actualTheme}"`,
        );
      }

      await page.locator("metre-home-stage .stage-hall").waitFor();
      await page.getByText(SESSION_LABEL, { exact: true }).first().waitFor();
      await assertVisualState(page, shot.theme, { forbidEmpty: false });
      const home = page.locator("metre-home-stage .stage-hall");
      const composer = page.locator("metre-composer-bar .stagefx-hall");
      console.log("Main skyline placement:", {
        stage: await home.first().boundingBox(),
        composer: (await composer.count()) > 0 ? await composer.first().boundingBox() : null,
        recaps: await page.locator("metre-recap-bar").count(),
      });
      await capture(page, pageErrors, "442-main-empty-stage-day.png");
    } finally {
      await context.close();
    }
  }
} finally {
  if (browser) {
    await browser.close().catch(() => {});
  }
  for (const client of wss.clients) {
    client.terminate();
  }
  await new Promise((resolve) => {
    wss.close(() => resolve());
  });
  server.closeAllConnections?.();
  await new Promise((resolve) => {
    server.close(() => resolve());
  });
}
