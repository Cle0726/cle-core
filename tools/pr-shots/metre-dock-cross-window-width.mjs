#!/usr/bin/env node
// Hosted only: two real standalone /metre/ pages within one Chromium storage
// context. Original known-good live board and mock WS fixture from
// 85edea0899a587ac6241874910a025f537f0cd74:tools/pr-shots/471-board-wire.mjs.
// This is neither a physical desktop test nor a live gateway.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = "tools/pr-shots/metre-dock-cross-window-width.mjs";
const APP = "apps/metre-web";
const PRODUCT = APP + "/src/components/shell/metre-live-layout.ts";
const HEADS = {
  "6b4a283c2ee2ca5bbc05387dcb89dfc65f4f5e3a": { follows: false, blob: "18aa0185d3778e6559361d29c12a445135a195c4" },
  "bdf560437b31b451fb1276af2dd0deb26ac7136e": { follows: true, blob: "fd4fa3352c3906bad915d2d42d3f643686eaba35" },
};

function checkPin(head, target, blob, clean) {
  assert.equal(head, target, "dispatch did not check out exact input");
  const pin = HEADS[head];
  assert(pin && pin.blob === blob && clean, "wrong reviewed product head or dirty inputs");
  return pin;
}

const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 2;
function width(value) {
  assert(/^[1-9]\d*$/.test(value ?? ""), "dock width preference is not an integer");
  return Number(value);
}
function verify(peer, result, shouldFollow) {
  const { initial, first, narrow, narrowPeer, restored, reset } = peer;
  const { firstWidth, secondWidth, nativeWrites } = result;
  assert(near(initial, reset), "peer did not return to the same dock default after the real reset");
  assert(Math.abs(firstWidth - initial) > 20 && Math.abs(secondWidth - initial) > 20 &&
    Math.abs(firstWidth - secondWidth) > 40, "fixture width changes are not distinguishable");
  assert(near(first, shouldFollow ? firstWidth : initial), "first sibling readback");
  assert(near(narrowPeer, narrow), "changing desktop width altered the peer's mobile drawer");
  assert(near(restored, shouldFollow ? secondWidth : initial), "same peer node after widening");
  assert.equal(nativeWrites, 0, "peer wrote back the shared key");
}

function selfTest() {
  const stock = { initial:500, first:500, narrow:360, narrowPeer:360, restored:500, reset:500 };
  const candidate = { ...stock, first:600, restored:445 };
  const result = { firstWidth:600, secondWidth:445, nativeWrites:0 };
  verify(stock, result, false);
  verify(candidate, result, true);
  assert.throws(() => verify(stock, result, true));
  assert.throws(() => verify({ ...candidate, narrowPeer:410 }, result, true));
  assert.throws(() => verify({ ...candidate, restored:500 }, result, true));
  assert.throws(() => verify(candidate, { ...result, nativeWrites:1 }, true));
  assert.throws(() => verify(candidate, { ...result, firstWidth:501 }, true));
  const pin = Object.keys(HEADS)[1];
  assert(checkPin(pin, pin, HEADS[pin].blob, true).follows);
  assert.throws(() => checkPin(pin, "other", HEADS[pin].blob, true));
  assert.throws(() => checkPin(pin, pin, "other", true));
  assert.throws(() => checkPin(pin, pin, HEADS[pin].blob, false));
  assert.throws(() => width("fake"));
  assert.equal(width("600"), 600);
  console.log("dock cross-window helper: 13/13 offline strategies and pin checks");
}

const here = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(here), "../..");
const distRoot = path.join(repoRoot, "dist", "metre-web");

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
  const url = new URL(req.url, "http://fixture");
  if (url.pathname === "/metre/control-ui-config.json") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        metreWebEnabled: true,
        basePath: "/metre",
        wsUrl: `ws://127.0.0.1:${port}/ws`,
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
      return method === "agents.bridge.getSession" ? { session: null } : undefined;
  }
}

const PANEL_KEY = "pk.metre.board.width";

const fixtureWrites = [];
const writableRpc = /(?:^|\.)(?:send|abort|steer|request|resolve|cancel|set|apply|patch|replace|update|put|delete|install|start|stop|purge|add|remove|mutate|create|copy|attach|bind|select)(?:\.|$)/;
function installStorageWitness(key) {
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  const storage = window.localStorage;
  const native = Storage.prototype;
  const writes = [], events = [];
  function record(method, args) {
    if (this === storage && (method === "clear" || String(args[0]) === key)) {
      writes.push({ method, value: method === "setItem" ? String(args[1]) : null });
    }
  }
  for (const method of ["setItem", "removeItem", "clear"]) {
    const original = native[method];
    native[method] = function (...args) {
      const result = Reflect.apply(original, this, args);
      record.call(this, method, args);
      return result;
    };
  }
  window.addEventListener("storage", (event) => {
    if (event.storageArea === storage && event.key === key) {
      events.push({ trusted:event.isTrusted, value:event.newValue, fromOrigin:new URL(event.url).origin });
    }
  });
  const NativeWebSocket = window.WebSocket;
  window.WebSocket = class CheckedLoopbackSocket extends NativeWebSocket {
    constructor(input, protocols) {
      const u = new URL(input, location.href);
      if (u.protocol !== "ws:" || u.hostname !== location.hostname || u.port !== location.port) {
        throw new Error("non-loopback gateway connection rejected");
      }
      if (protocols === undefined) super(input);
      else super(input, protocols);
    }
  };
  window.qaDockWidth = { writes, events, identity: null, pointer: [] };
}

async function startPage(context, origin, name) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", () => errors.push("uncaught page error"));
  await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION_KEY) + "&qa-tab=" + name);
  await page.getByText("正在核对旧项目的兼容行为。", { exact: true }).waitFor();
  const app = page.locator("metre-app");
  const layout = app.locator("metre-live-layout.live-shell");
  const pane = layout.locator(".stack-workbench");
  const stage = layout.locator(".stack-stage");
  const grip = layout.getByRole("separator", { name:"调整副栏宽度", exact:true });
  await app.locator("metre-topbar").getByRole("button", {name:"总谱", exact:true}).click();
  await pane.waitFor({ state:"visible" });
  await stage.waitFor({ state:"visible" });
  await app.locator("metre-ensemble-board").getByText("同步接口快照", { exact:true }).waitFor();
  assert.equal(await layout.count(), 1);
  await layout.evaluate((shell) => {
    const root = shell.shadowRoot;
    const p = root.querySelector(".stack-workbench");
    const grip = p.querySelector(".workbench-grip");
    window.qaDockWidth.identity = { shell, pane:p };
    for (const type of ["pointerdown", "pointermove", "pointerup", "dblclick"]) {
      grip.addEventListener(type, (event) => {
        if (event.isTrusted) window.qaDockWidth.pointer.push(type);
      });
    }
  });
  return {page, layout, pane, grip, errors};
}

async function measure(tab) {
  return tab.layout.evaluate((shell) => {
    const root = shell.shadowRoot, pane = root.querySelector(".stack-workbench");
    const sidebar = root.querySelector(".stack-sidebar");
    const grip = pane.querySelector(".workbench-grip");
    const q = window.qaDockWidth;
    const rect = pane.getBoundingClientRect();
    return { mode:root.querySelector(".shell").getAttribute("data-split-mode"),
      viewport:innerWidth, width:rect.width, top:rect.top, shown:!pane.hidden && rect.height > 0,
      min:grip ? Number(grip.getAttribute("aria-valuemin")) : null,
      max:grip ? Number(grip.getAttribute("aria-valuemax")) : null,
      aria:grip ? Number(grip.getAttribute("aria-valuenow")) : null,
      grip:!!grip, sidebarHidden:getComputedStyle(sidebar).display === "none",
      identity:q.identity.shell === shell && q.identity.pane === pane,
      writes:[...q.writes], events:[...q.events], pointer:[...q.pointer] };
  });
}

async function settleLayout(tab) {
  await tab.page.bringToFront();
  await tab.layout.evaluate(async (layout) => {
    await layout.updateComplete;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await layout.updateComplete;
  });
}

async function matchWidth(tab, expected) {
  await tab.page.waitForFunction((target) => {
    const layout = document.querySelector("metre-app")?.shadowRoot
      ?.querySelector("metre-live-layout")?.shadowRoot;
    const pane = layout?.querySelector(".stack-workbench");
    const grip = pane?.querySelector(".workbench-grip");
    return !!grip && Number(grip.getAttribute("aria-valuenow")) === target
      && Math.abs(pane.getBoundingClientRect().width - target) <= 2;
  }, expected, { timeout: 7000 });
}

async function dragTo(tab, direction) {
  await tab.page.bringToFront();
  await tab.grip.click({ trial:true });
  const current = await measure(tab);
  assert.equal(current.mode, "dock");
  assert(current.grip && current.aria > 0 && near(current.aria, current.width));
  const desired = direction === "larger"
    ? Math.min(current.max - 10, current.aria + 86)
    : Math.max(current.min + 10, current.aria - 148);
  assert(Math.abs(desired - current.aria) > 65, "dock fixture lacks sufficient drag distance");
  const box = await tab.grip.boundingBox();
  assert(box && box.width > 0 && box.height > 0);
  const x = box.x + box.width/2, y = box.y + Math.min(box.height/4, 120);
  const to = x + current.aria - desired;
  assert(to > 2 && to < current.viewport - 2);
  await tab.page.mouse.move(x, y);
  await tab.page.mouse.down();
  try { await tab.page.mouse.move(to, y, { steps:8 }); }
  finally { await tab.page.mouse.up(); }
  const stored = width(await tab.page.evaluate((k) => localStorage.getItem(k), PANEL_KEY));
  assert(near(stored, desired), "native A did not save the intended drag");
  await matchWidth(tab, stored);
  const actual = await measure(tab);
  assert(actual.pointer.includes("pointerdown") && actual.pointer.includes("pointermove") &&
    actual.pointer.includes("pointerup"), "no native trusted pointer lifecycle");
  return stored;
}

async function waitForPeer(tab, origin, index, value) {
  await tab.page.bringToFront();
  await tab.page.waitForFunction((count) => window.qaDockWidth.events.length >= count, index + 1,
    { timeout: 8000 });
  await settleLayout(tab);
  const data = await measure(tab);
  assert.equal(data.events.length, index + 1, "expected exactly one cross-page event per completed action");
  assert.deepEqual(data.events[index], { trusted:true, value, fromOrigin:origin });
  assert(data.identity && data.shown, "peer was replaced/reloaded or lost the workbench");
  assert.equal(data.writes.length, 0, "peer wrote back shared width");
  assert.equal(await tab.page.evaluate((key) => localStorage.getItem(key), PANEL_KEY), value);
  return data;
}

async function run() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted only; use --self-test offline");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert(process.argv.length === 4 && process.argv[2] === "--out" && process.argv[3]);
  const git = (...args) => execFileSync("git", args, { cwd:repoRoot, encoding:"utf8" }).trim();
  const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pinHead = git("rev-parse", "HEAD");
  const helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[0-9a-f]{40}$/);
  const helperBlob = git("rev-parse","--verify",helper + ":" + SCRIPT_PATH);
  assert.equal(git("hash-object","--no-filters", SCRIPT_PATH), helperBlob);
  const pin = checkPin(pinHead, dispatch.inputs?.sha, git("hash-object","--no-filters",PRODUCT),
    git("status","--porcelain=v1","--untracked-files=all","--",APP,"pnpm-lock.yaml") === "");
  const helperHash = createHash("sha256").update(fs.readFileSync(here)).digest("hex");
  console.log(JSON.stringify({head:pinHead, helper, helperBlob, helperHash, mode:"bare",
    appTree:git("rev-parse",pinHead+":"+APP), node:process.version}));
  execFileSync(process.execPath, [path.join(repoRoot,"node_modules","vite","bin","vite.js"),"build"],
    { cwd:path.join(repoRoot,APP), stdio:"inherit" });
  assert(fs.existsSync(path.join(distRoot,"index.html")));
  const out = path.resolve(process.argv[3]);
  fs.mkdirSync(out, {recursive:true});

  const { WebSocketServer } = await import("ws");
  const wss = new WebSocketServer({ server });
  wss.on("connection", (socket) => {
    const send = (frame) => { if (socket.readyState === 1) socket.send(JSON.stringify(frame)); };
    send({ type:"event", event:"connect.challenge", payload:{nonce:"qa-dock-cross-window"} });
    socket.on("message", (data) => {
      const frame = JSON.parse(String(data));
      if (frame?.type !== "req") return;
      if (writableRpc.test(frame.method)) fixtureWrites.push(frame.method);
      const payload = frame.method === "connect"
        ? {type:"hello-ok", protocol:4, policy:{tickIntervalMs:600000}}
        : reply(frame.method, frame.params);
      send(payload === undefined
        ? {type:"res", id:frame.id, ok:false, error:{code:"unavailable", message:"read-only fixture"}}
        : {type:"res", id:frame.id, ok:true, payload});
    });
  });
  let browser, context;
  try {
    await new Promise((resolve, reject) => {
      server.once("error",reject);
      server.listen(0,"127.0.0.1",resolve);
    });
    port = server.address().port;
    const origin = "http://127.0.0.1:"+port;
    const { chromium } = await import("playwright");
    browser = await chromium.launch({headless:true});
    console.log("dock cross-window Chromium "+browser.version());
    context = await browser.newContext({viewport:{width:1440,height:900},locale:"zh-CN",
      colorScheme:"light",reducedMotion:"reduce",deviceScaleFactor:1,serviceWorkers:"block"});
    await context.route("**/*",(route) =>
      new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
    await context.addInitScript(installStorageWitness, PANEL_KEY);
    const a = await startPage(context,origin,"A");
    const b = await startPage(context,origin,"B");
    const a0 = await measure(a), b0 = await measure(b);
    assert(a0.identity && b0.identity && a0.mode==="dock" && b0.mode==="dock");
    assert(a0.grip && b0.grip && near(a0.width,b0.width) && a0.writes.length===0 && b0.writes.length===0);
    assert.equal(await a.page.evaluate((k)=>localStorage.getItem(k), PANEL_KEY),null);

    const firstWidth=await dragTo(a,"larger");
    const afterFirst=await waitForPeer(b,origin,0,String(firstWidth));
    assert.equal(afterFirst.mode,"dock");
    if (pin.follows) await matchWidth(b,firstWidth);
    const first=(await measure(b)).width;
    assert(near(first,pin.follows?firstWidth:b0.width));
    await a.pane.screenshot({path:path.join(out,"dock-cross-window-A-first.png")});
    await b.pane.screenshot({path:path.join(out,"dock-cross-window-B-first.png")});

    await b.page.setViewportSize({width:820,height:900});
    await settleLayout(b);
    const narrow=await measure(b);
    assert(narrow.identity && narrow.mode==="overlay" && narrow.viewport===820 &&
      !narrow.grip && narrow.shown && narrow.sidebarHidden);
    const secondWidth=await dragTo(a,"smaller");
    const narrowPeer=await waitForPeer(b,origin,1,String(secondWidth));
    assert(narrowPeer.mode==="overlay" && !narrowPeer.grip && narrowPeer.sidebarHidden);
    assert(near(narrowPeer.width,narrow.width));
    await b.pane.screenshot({path:path.join(out,"dock-cross-window-B-overlay.png")});

    await b.page.setViewportSize({width:1440,height:900});
    await settleLayout(b);
    if (pin.follows) await matchWidth(b,secondWidth);
    const restored=await measure(b);
    assert(restored.identity && restored.mode==="dock" && restored.grip && restored.shown);
    await b.pane.screenshot({path:path.join(out,"dock-cross-window-B-restored.png")});
    assert.deepEqual((await measure(a)).writes,[
      {method:"setItem",value:String(firstWidth)}, {method:"setItem",value:String(secondWidth)},
    ],"A must persist its width once per completed drag");

    await a.page.bringToFront();
    await a.grip.dblclick();
    const reset=await waitForPeer(b,origin,2,null);
    assert.equal((await measure(a)).pointer.at(-1),"dblclick","reset was not a trusted double-click");
    assert.deepEqual((await measure(a)).writes,[
      {method:"setItem",value:String(firstWidth)}, {method:"setItem",value:String(secondWidth)},
      {method:"removeItem",value:null},
    ],"A writes only completed drags and deliberate reset");
    const peer={initial:b0.width,first,narrow:narrow.width,narrowPeer:narrowPeer.width,
      restored:restored.width,reset:reset.width};
    verify(peer,{firstWidth,secondWidth,nativeWrites:reset.writes.length},pin.follows);
    assert.deepEqual(a.errors.concat(b.errors),[]);
    assert.deepEqual(fixtureWrites,[]);
    assert.equal((await measure(a)).events.length, 0, "writer saw an unexpected same-page storage echo");
    console.log(JSON.stringify({peer,firstWidth,secondWidth,trustedPeerEvents:reset.events,
      peerWriteCount:0,peerIdentityRestored:true,fixtureWriteAttempts:0}));
  } finally {
    await context?.close();
    await browser?.close();
    for(const ws of wss.clients) ws.close();
    await new Promise((resolve)=>wss.close(resolve));
    if(server.listening) await new Promise((resolve)=>server.close(resolve));
  }
}

if (process.argv.includes("--self-test")) selfTest();
else await run();
