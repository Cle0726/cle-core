import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { WebSocketServer } from "ws";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");

const helperScript = "tools/pr-shots/metre-draft-stash-ime.mjs";
const pins = {
  baseline: "f4cd4992a85353078ee748c1dda6f5bfd5f85889", candidate: "e5ece5b67058c5911f9712085836de03009434d4",
  product: {"apps/metre-web/src/components/composer/metre-draft-stash.ts":"31f74280bae81d73a1a925f20cb5bd46fb595c3d",
    "apps/metre-web/src/components/composer/metre-draft-stash.test.ts":"84d430e92bfe5317266341bdbdc741f5d14ec3b7"},
};
assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted acceptance only");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "use hosted Chromium");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.ok(!process.argv.includes("--skip-build"), "fresh reviewed app source required");
const dispatchEventJson = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const helperSha = process.env.GITHUB_SHA;
assert.match(helperSha ?? "", /^[a-f0-9]{40}$/);
assert.equal(dispatchEventJson.inputs?.script, helperScript);
const appPin = dispatchEventJson.inputs?.sha;
assert.ok(appPin === pins.baseline || appPin === pins.candidate, "exact old/new app pins only");
const proofPhase = appPin === pins.baseline ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
assert.equal(git("rev-parse", "HEAD"), appPin, "wrong app checkout");
assert.equal(
  git("rev-list", "--parents", "-n", "1", helperSha),
  helperSha + " " + pins.baseline,
);
assert.equal(
  git("diff", "--name-only", "--no-renames", pins.baseline, helperSha),
  helperScript,
);
assert.equal(process.platform, "linux");
const helperBlob = git("rev-parse", helperSha + ":" + helperScript);
assert.equal(git("hash-object", "--no-filters", helperScript), helperBlob, "wrong helper bytes");
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
  "dirty app source",
);
if (proofPhase === "candidate") {
  assert.equal(git("rev-list", "--parents", "-n", "1", appPin), appPin + " " + pins.baseline);
  assert.deepEqual(
    git("diff", "--name-only", "--no-renames", pins.baseline, appPin).split("\n").toSorted(),
    Object.keys(pins.product).toSorted(),
  );
  for (const [productPath, productBlob] of Object.entries(pins.product)) {
    assert.equal(
      git("ls-tree", appPin, "--", productPath),
      "100644 blob " + productBlob + "\t" + productPath,
    );
  }
}
console.log(JSON.stringify({ app: appPin, phase: proofPhase, helper: helperSha, helperBlob }));

const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("Missing --out directory");
}
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "pr-shots");
assert.equal(out, path.resolve(repoRoot, "shots"));
fs.mkdirSync(out, { recursive: true });

// apps/metre-web/vite.config.ts's own build.outDir (emptyOutDir: true).
const distRoot = path.join(repoRoot, "dist", "metre-web");
execFileSync(
  process.execPath,
  [path.join(repoRoot, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(repoRoot, "apps", "metre-web"), stdio: "inherit" },
);
if (!fs.existsSync(path.join(distRoot, "index.html"))) {
  throw new Error(`vite build did not produce ${path.join(distRoot, "index.html")}`);
}

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

let port = 0;
const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    operations.push(req.method);
    res.writeHead(405).end("read-only fixture");
    return;
  }
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
      }),
    );
    return;
  }
  if (!url.pathname.startsWith("/metre/")) {
    res.writeHead(404);
    res.end("only /metre/* is served");
    return;
  }
  const relative = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
  const file = path.resolve(distRoot, relative);
  if (file !== distRoot && !file.startsWith(distRoot + path.sep)) {
    res.writeHead(403);
    res.end("path escapes dist root");
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end(`missing ${relative}`);
    return;
  }
  res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
  res.end(fs.readFileSync(file));
});

const SESSION_KEY = "agent:main:demo-1";
const SESSION_LABEL = "接口调整";
const NOW = Date.now();
const MEMORY_TEXT = "保留旧字段，兼容已有项目。";
const usage = { inputTokens: 1200, outputTokens: 800, totalTokens: 2000, points: 3 };
const voice = (threadId, title, extra = {}) => ({
  threadId,
  parentThreadId: SESSION_KEY,
  title,
  model: "gpt-5.5",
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
  voices: [
    voice("agent:main:subagent:api-review", "整理接口"),
    voice("agent:main:subagent:contract-tests", "补单测", { doing: false }),
  ],
  plan: [
    { id: "s1", text: "核对接口契约", state: "done" },
    { id: "s2", text: "同步接口快照", state: "active" },
    { id: "s3", text: "复核边界状态", state: "pending" },
  ],
  pending: [
    {
      id: "p1",
      threadId: "agent:main:subagent:contract-tests",
      source: "user_question",
      summary: "是否沿用旧字段名？",
      createdAt: 1_700_000_030_000,
    },
  ],
  changes: [
    {
      threadId: "agent:main:subagent:api-review",
      path: "src/contracts.ts",
      added: 78,
      removed: 0,
      at: 1_700_000_040_000,
    },
  ],
  measures: [
    {
      id: "m1",
      sequence: 1,
      threadId: "agent:main:subagent:api-review",
      kind: "tool",
      label: "读取接口定义",
      at: 1_700_000_020_000,
    },
  ],
  errors: [],
  usage,
  rawCount: 4,
  lastSequence: 1,
};

const sessions = [{ key: SESSION_KEY, label: SESSION_LABEL, updatedAt: NOW, model: "gpt-5.5" }];

function reply(method, params) {
  const threadId = params?.threadId ?? SESSION_KEY;
  switch (method) {
    case "sessions.list":
      return { sessions };
    case "chat.history":
      return {
        sessionKey: SESSION_KEY,
        messages: [
          {
            id: "api-u1",
            role: "user",
            content: [{ type: "text", text: "核对这一轮接口调整。" }],
            timestamp: NOW - 60000,
          },
          {
            id: "api-a1",
            role: "assistant",
            content: [{ type: "text", text: "正在核对旧项目的兼容行为。" }],
            timestamp: NOW,
          },
        ],
      };
    case "metre.board.snapshot":
      return snapshot;
    case "metre.board.pendingCount":
      return { count: snapshot.pending.length };
    case "metre.board.externalVoices":
      return { voices: [] };
    case "thread.events.replay":
      return { threadId, mode: "snapshot", events: [], lastSequence: 0, synchronized: true };
    case "thread.pending.list":
      return { threadId, pending: [] };
    case "thread.background.list":
      return { threadId, jobs: [] };
    case "exec.approvals.get":
      return {
        exists: true,
        hash: "approvals-1",
        file: { version: 1, defaults: { security: "allowlist", ask: "on-miss" }, agents: {} },
      };
    case "pinkie.guard.metreStatus":
    case "pinkie.guard.status":
      return { locked: false };
    case "pinkie.metre.memory":
      return {
        ok: true,
        items: [
          {
            id: "memory-1",
            category: "project",
            categoryName: "项目约定",
            pinned: false,
            text: MEMORY_TEXT,
            updatedAt: NOW,
          },
        ],
      };
    default:
      return ["agents.bridge.availability", "agents.bridge.catalog", "agents.bridge.listSessions"].includes(method) ? { ok: true, agents: [] } : undefined;
  }
}

const calls = [];
const operations = [];
const mutating =
  /^(?:chat\.(?:send|abort)|sessions\.(?:patch|delete|archive|reset|create)|thread\.pending\.(?:resolve|cancel)|exec\.approvals\.(?!get$).+|config\.(?:set|apply|patch)|models\.select|agents\.bridge\.(?:start|sendTurn|stop|respondApproval)|pinkie\.guard\.(?:unlock|lock)|workbench\..+)$/;
const wsCount = { opened: 0 };
const allowedReads = new Set(["sessions.list", "chat.history", "metre.board.snapshot",
  "metre.board.pendingCount", "metre.board.externalVoices", "thread.events.replay",
  "thread.pending.list", "thread.background.list", "exec.approvals.get", "pinkie.guard.metreStatus",
  "pinkie.guard.status", "pinkie.metre.memory", "agents.bridge.availability", "agents.bridge.catalog",
  "agents.bridge.listSessions", "agents.bridge.getSession", "pinkie.engines.status", "sessions.usage"]);
const wss = new WebSocketServer({ server, path: "/" });
wss.on("connection", (socket) => {
  wsCount.opened++;
  const send = (frame) => socket.send(JSON.stringify(frame));
  send({ type: "event", event: "connect.challenge", payload: { nonce: "board-471" } });
  socket.on("message", (raw) => {
    let frame;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (frame?.type !== "req") {
      return;
    }
    calls.push(frame.method);
    if (frame.method === "commands.list" && frame.params?.scope === "text" &&
        Object.keys(frame.params).length === 1) {
      // Normal startup reads the slash catalogue. Deliberately provide no command data.
      send({ type:"res", id:frame.id, ok:false, error:{code:"unavailable",message:"fixture catalogue not provided"} });
      return;
    }
    if (
      (frame.method !== "connect" && !allowedReads.has(frame.method)) || mutating.test(frame.method) ||
      (frame.method === "pinkie.metre.memory" && frame.params?.action !== "list")
    ) {
      operations.push(frame.method);
      send({ type: "res", id: frame.id, ok: false, error: { code: "fixture-read-only" } });
      return;
    }
    const payload =
      frame.method === "connect"
        ? { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600_000 } }
        : reply(frame.method, frame.params);
    send(
      payload === undefined
        ? {
            type: "res",
            id: frame.id,
            ok: false,
            error: { code: "unavailable", message: "method not configured" },
          }
        : { type: "res", id: frame.id, ok: true, payload },
    );
  });
});

await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve);
});
port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

async function witnessDraftStashIme({ page, origin, sessionKey, patched, capture }) {
  assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
  assert(typeof sessionKey === "string" && sessionKey.length > 0);
  assert(typeof patched === "boolean");
  assert.equal(new URL(page.url()).origin, origin);
  assert.equal(new URL(page.url()).pathname, "/metre/");

  const component = page.locator("metre-app metre-composer-bar metre-draft-stash");
  const badge = component.locator(".count");
  const menu = component.locator(".menu");
  const input = page.locator('metre-app metre-composer-bar textarea[aria-label="消息输入框"]');
  const snapshot = () =>
    page.evaluate(async () => {
      const p = window[Symbol.for("cle.syntheticDraftStashWitness")];
      await p.stash.updateComplete;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return {
        open: p.stash.open && p.stash.shadowRoot.querySelector(".menu") !== null,
        focus: p.focus(),
        esc: p.esc.map((entry) => ({
          trusted: entry.isTrusted,
          composing: entry.isComposing,
          keyCode: entry.keyCode,
          defaultPrevented: entry.defaultPrevented,
        })),
        targetHits: p.targetHits,
        starts: p.starts, updates: p.updates, marksAtKey: [...p.marksAtKey],
        inputPointer: p.inputPointer,
        writes: p.writes,
        stashUnchanged: p.currentValue() === p.seed,
      };
    });
  const resetObservation = () =>
    page.evaluate(() => {
      const p = window[Symbol.for("cle.syntheticDraftStashWitness")];
      p.esc.length = 0;
      p.targetHits = 0;
      p.starts = 0; p.updates = 0; p.composing = false; p.marksAtKey.length = 0;
      p.inputPointer = 0;
    });
  const openMenu = async () => {
    await badge.click({ timeout: 4000 });
    await menu.waitFor({ state: "visible", timeout: 4000 });
    const state = await snapshot();
    assert.equal(state.focus, "stash-action");
    assert.equal(state.open, true);
  };

  await component.waitFor({ state: "visible", timeout: 5000 });
  await input.waitFor({ state: "visible", timeout: 5000 });
  await page.evaluate(({ origin, sessionKey }) => {
    if (location.origin !== origin || location.pathname !== "/metre/") {
      throw Error("non-fixture location");
    }
    const key = Symbol.for("cle.syntheticDraftStashWitness");
    if (window[key]) {
      throw Error("duplicate fixture observer");
    }
    const app = document.querySelector("metre-app");
    const composer = app?.shadowRoot?.querySelector("metre-composer-bar");
    const stash = composer?.querySelector("metre-draft-stash");
    const input = composer?.shadowRoot?.querySelector("textarea");
    if (!stash || !input || input.value !== "" || input.disabled || stash.sessionKey !== sessionKey) {
      throw Error("requires the specified blank synthetic composer session");
    }
    const active = () => {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) {
        el = el.shadowRoot.activeElement;
      }
      return el;
    };
    const p = {
      stash,
      oldStorage: stash.storage,
      seed: JSON.stringify([{ id: "fixture-row", text: "synthetic item", at: 1700000000000 }]),
      writes: 0,
      esc: [],
      targetHits: 0,
      starts: 0, updates: 0, composing: false, marksAtKey: [],
      inputPointer: 0,
      focus() {
        const el = active();
        if (el === input) return "composer";
        if (el === stash.shadowRoot.querySelector(".count")) return "stash-count";
        if (el === stash.shadowRoot.querySelector(".rest")) return "stash-rest";
        if (el?.closest(".menu")) return "stash-action";
        return "other";
      },
    };
    const stashKey = "pinkie.metreStash.v1:" + sessionKey;
    const values = new Map([[stashKey, p.seed]]);
    const allow = (storageKey) => {
      if (storageKey !== stashKey) {
        throw Error("fixture rejects a second session");
      }
    };
    stash.storage = {
      getItem(storageKey) { allow(storageKey); return values.get(storageKey) ?? null; },
      setItem(storageKey, value) { allow(storageKey); p.writes++; values.set(storageKey, value); },
      removeItem(storageKey) { allow(storageKey); p.writes++; values.delete(storageKey); },
    };
    p.currentValue = () => values.get(stashKey);
    // Keep references only inside the disposable page until proof is summarized;
    // no event.data, input value, raw text, or identity leaves the page.
    p.windowKey = (event) => {
      if (event.key === "Escape" && p.esc.length < 3) {
        p.esc.push(event);
        p.marksAtKey.push({ active: p.composing, starts: p.starts, updates: p.updates,
          inputFocused: active() === input, inputOrigin: event.composedPath()[0] === input,
          inputMounted: input.isConnected });
      }
    };
    p.targetKey = (event) => {
      if (event.key === "Escape" && event.isTrusted) p.targetHits++;
    };
    p.compositionStart = (event) => {
      if (event.isTrusted && active() === input) { p.starts++; p.composing = true; }
    };
    p.compositionUpdate = (event) => {
      if (p.composing && event.isTrusted && active() === input) p.updates++;
    };
    p.compositionEnd = () => { p.composing = false; };
    p.pointer = (event) => {
      if (event.isTrusted && event.composedPath().includes(input)) p.inputPointer++;
    };
    p.detach = () => {
      window.removeEventListener("keydown", p.windowKey, true);
      window.removeEventListener("pointerdown", p.pointer, true);
      input.removeEventListener("keydown", p.targetKey);
      input.removeEventListener("compositionstart", p.compositionStart);
      input.removeEventListener("compositionupdate", p.compositionUpdate);
      input.removeEventListener("compositionend", p.compositionEnd);
      stash.open = false;
      stash.storage = p.oldStorage;
      delete window[key];
    };
    window.addEventListener("keydown", p.windowKey, true);
    window.addEventListener("pointerdown", p.pointer, true);
    input.addEventListener("keydown", p.targetKey);
    input.addEventListener("compositionstart", p.compositionStart);
    input.addEventListener("compositionupdate", p.compositionUpdate);
    input.addEventListener("compositionend", p.compositionEnd);
    window[key] = p;
  }, { origin, sessionKey });

  let cdp;
  try {
    await openMenu();
    await resetObservation();
    await page.keyboard.press("Escape");
    const ordinary = await snapshot();
    assert.equal(ordinary.esc.length, 1);
    assert.deepEqual(ordinary.esc[0], {
      trusted: true, composing: false, keyCode: 27, defaultPrevented: true,
    });
    assert.equal(ordinary.open, false);
    assert.equal(ordinary.focus, "stash-count");
    await capture("ordinary-escape", ordinary);

    await openMenu();
    await resetObservation();
    await input.click({ timeout: 4000 });
    const outside = await snapshot();
    assert.equal(outside.esc.length, 0);
    assert.equal(outside.inputPointer, 1);
    assert.equal(outside.open, false);
    assert.equal(outside.focus, "composer");
    await capture("outside-pointer", outside);

    await openMenu();
    let foundInput = false;
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("Shift+Tab");
      const state = await snapshot();
      assert.equal(state.open, true, "reverse tab must not dismiss the stash");
      if (state.focus === "composer") {
        foundInput = true;
        break;
      }
    }
    assert(foundInput, "reverse keyboard navigation did not restore composer focus");
    await capture("pre-composition", await snapshot());
    await resetObservation();
    cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown", key: "Escape", code: "Escape",
      windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
    });
    const composing = await snapshot();
    assert.equal(composing.marksAtKey.length, 1);
    const marked = composing.marksAtKey[0];
    assert.ok(marked.active && marked.starts >= 1 && marked.updates >= 1 &&
      marked.inputFocused && marked.inputOrigin && marked.inputMounted,
      "unexercised: no live trusted composition start/update before Escape at original focused textarea");
    if (composing.starts < 1 || composing.esc.length !== 1 || !composing.esc[0].trusted ||
        (!composing.esc[0].composing && composing.esc[0].keyCode !== 229)) {
      throw Error("unexercised: no trusted marked Escape observed at window capture");
    }
    assert.equal(composing.open, patched);
    assert.equal(composing.focus, patched ? "composer" : "stash-count");
    assert.equal(composing.esc[0].defaultPrevented, !patched);
    assert.equal(composing.targetHits, patched ? 1 : 0);
    for (const state of [ordinary, outside, composing]) {
      assert.equal(state.writes, 0);
      assert.equal(state.stashUnchanged, true);
    }
    await capture("composing-escape", composing);
    return { ordinary, outside, composing };
  } finally {
    if (cdp) {
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp", key: "Escape", code: "Escape",
        windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27,
      }).catch(() => {});
      await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 })
        .catch(() => {});
      await cdp.detach().catch(() => {});
    }
    await page.evaluate(() => window[Symbol.for("cle.syntheticDraftStashWitness")]?.detach());
  }
}

const denied = [];
const pageErrors = [];
const shotNames = [];
let browser;
let context;
try {
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 960, height: 820 }, locale: "zh-CN",
    deviceScaleFactor: 1, reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin && url.pathname === "/favicon.ico" && req.method() === "GET") return route.fulfill({ status:204, body:"" });
    if (url.origin === origin && url.pathname.startsWith("/metre/") && ["GET","HEAD"].includes(req.method())) return route.continue();
    denied.push("non-fixture HTTP"); await route.abort("blockedbyclient");
  });
  await context.routeWebSocket("**/*", async socket => {
    if (socket.url() === origin.replace(/^http:/,"ws:") + "/") return socket.connectToServer();
    denied.push("non-fixture websocket"); await socket.close({ code: 1008, reason: "fixture only" });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", () => pageErrors.push("pageerror"));
  await page.addInitScript(() => localStorage.setItem("pk.metre.theme.mode", "day"));
  await page.goto(origin + "/metre/?theme=day&session=" + encodeURIComponent(SESSION_KEY));
  await page.waitForFunction(key => {
    const app = document.querySelector("metre-app");
    return app?.model?.selectedKey === key &&
      app?.shadowRoot?.querySelector("metre-composer-bar")?.querySelector("metre-draft-stash")?.sessionKey === key;
  }, SESSION_KEY);
  await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
  const sideButton = page.locator("metre-topbar").getByRole("button", {name: "切换侧边栏", exact:true});
  if (await sideButton.getAttribute("aria-expanded") === "true") await sideButton.click();
  const shots = {};
  const observations = await witnessDraftStashIme({ page, origin, sessionKey: SESSION_KEY,
    patched: proofPhase === "candidate", capture: async (slug) => {
      // Do not add status overlays: artifact originals show the real product only.
      const filename = "draft-stash-ime-" + proofPhase + "-" + slug + ".png";
      const bytes = await page.screenshot({ path: path.join(out, filename), animations:"disabled" });
      shots[filename] = createHash("sha256").update(bytes).digest("hex");
      shotNames.push(filename);
    } });
  assert.equal(shotNames.length,4);
  assert.ok(wsCount.opened >= 1 && calls.includes("connect") && calls.includes("sessions.list") && calls.includes("chat.history"));
  assert.deepEqual(operations, [], "write or unexpected RPC");
  assert.deepEqual(denied, []); assert.deepEqual(pageErrors, []);
  const r = { app:appPin, helper:helperSha, helperBlob, phase:proofPhase, chromium:browser.version(),
    page:"built /metre/", strategy:"CDP composition + trusted Chromium keyboard; no physical IME claim",
    observations, shots, reads:[...new Set(calls)].sort(), wsConnections:wsCount.opened,
    backendWrites:operations.length, forbiddenNetwork:denied.length, pageErrors:pageErrors.length };
  console.log("DRAFT_STASH_IME_RECEIPT " + JSON.stringify(r));
} finally {
  await context?.close();
  await browser?.close();
  for (const socket of wss.clients) socket.terminate();
  await new Promise(resolve => wss.close(resolve));
  await new Promise(resolve => server.close(resolve));
}
