#!/usr/bin/env node
// Hosted only: native /metre/ actual timeline disclosure; loopback synthetic replay, no tools executed.
// Same reviewed read-only bootstrap/socket as the queued approval hosted helper 8b655cc3.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HEADS = {
  "08271063c33b4cf5c7ca775928206d16a292103e": { candidate: false, blob: "19fd08ae620ad979b5784a38707a9e42defab323" },
  "8a8a9e7ef5c710d54e73c67a4f1553f0261bcad5": { candidate: true, blob: "8705db7aa0a46b576d292bf0eae8349a5805be46" },
};
const APP = "apps/metre-web";
const TOOL_SOURCE = "apps/metre-web/src/components/tool-cards/metre-tool-card.ts";
const SESSION = "agent:metre:qa-tool-disclosure";
const OUTPUT = "synthetic mounted tool result";
const LABEL = "read";

function cards(threadId) {
  return [{
    sequence: 1, threadId, kind: "tool_call", at: Date.now(),
    payload: { toolName: LABEL, status: "completed", stdout: OUTPUT },
  }];
}

function verifyState(state, candidate, open, expectedKeys, openId) {
  assert(state.requestedFixture, "real app never requested the synthetic session replay");
  assert.equal(state.title, LABEL, "wrong native tool card");
  assert.equal(state.expanded, open ? "true" : "false");
  assert.equal(state.decisions, 0, "fixture tried a mutating request");
  assert.deepEqual(state.keys, expectedKeys, "keyboard disclosure did not use real trusted events");
  assert.equal(state.copyClicks, 0, "must not invoke clipboard behavior");
  assert.deepEqual(state.controlsOrder, open ? ["header", "copy"] : ["header"]);
  assert(state.headerFocused, "disclosure moved keyboard focus off the summary");
  if (open) {
    assert(state.body && state.belowSummary && state.withinCard, "details moved beside/above or outside the summary");
    assert(state.association && state.controls === state.bodyId && state.bodyId, "open details ID does not resolve");
    assert.equal(state.output, OUTPUT);
  } else {
    assert(!state.body && !state.association && !state.output, "folded details are still projected");
    if (candidate) {
      assert.equal(state.controls, null, "folded control advertises an absent target");
    } else {
      assert(state.controls && (!openId || openId === state.controls), "expected stock dangling relation not reproduced");
    }
  }
}

function selfTest() {
  const stock = { requestedFixture: true, title:LABEL, expanded:"false", decisions:0,
    keys:[], copyClicks:0, controlsOrder:["header"], headerFocused:true, body:false,
    association:false, controls:"r", output:"" };
  const candidate = { ...stock, controls:null };
  const open = { ...candidate, expanded:"true", keys:["Enter"], body:true, belowSummary:true,
    withinCard:true, association:true, controls:"r", bodyId:"r", output:OUTPUT, controlsOrder:["header","copy"] };
  verifyState(stock, false, false, []);
  verifyState(candidate, true, false, []);
  verifyState(open, true, true, ["Enter"]);
  verifyState({ ...candidate, keys:["Enter"," "] }, true, false, ["Enter"," "], "r");
  assert.throws(() => verifyState(stock, true, false, []));
  assert.throws(() => verifyState({ ...open, belowSummary:false }, true, true, ["Enter"]));
  assert.throws(() => verifyState({ ...open, association:false }, true, true, ["Enter"]));
  assert.throws(() => verifyState({ ...open, keys:[] }, true, true, ["Enter"]));
  assert.throws(() => verifyState({ ...open, controlsOrder:["copy","header"] }, true, true, ["Enter"]));
  assert.throws(() => verifyState({ ...candidate, copyClicks:1 }, true, false, []));
  assert.throws(() => verifyState({ ...candidate, decisions:1 }, true, false, []));
  assert.throws(() => verifyState({ ...candidate, requestedFixture:false }, true, false, []));
  assert.equal(cards(SESSION)[0].payload.stdout, OUTPUT);
  console.log("tool-disclosure-helper: 13/13 offline shape/assertion checks");
}

function installReadOnlyFixture({ sessionKey, events }) {
  const now = Date.now();
  const state = { decisionAttempts: 0, requestedFixture: false };
  const readonly = {
    "sessions.list": () => ({ sessions: [
      { key: sessionKey, label: "Tool display fixture", updatedAt: now, hasActiveRun: false },
    ] }),
    "chat.history": () => ({ sessionKey, messages: [] }),
    "thread.events.replay": (p) => {
      const owned = p?.threadId === sessionKey;
      state.requestedFixture ||= owned;
      return { threadId: p?.threadId ?? sessionKey, mode: "snapshot",
        events: owned ? events : [], lastSequence: owned ? events.length : 0, synchronized: true };
    },
    "thread.pending.list": (p) => ({ threadId: p?.threadId ?? sessionKey, pending: [], descendants: [] }),
    "thread.background.list": (p) => ({ threadId: p?.threadId ?? sessionKey, jobs: [] }),
    "exec.approvals.get": () => ({ hash: "display-fixture", file: { version: 1, agents: {} } }),
    "agents.bridge.getSession": () => ({ session: null }),
  };

  class FixtureSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = 0;
    constructor(url) {
      super();
      this.url = String(url);
      const socketUrl = new URL(this.url, location.href);
      assertLocal(socketUrl);
      setTimeout(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        this.push({ type: "event", event: "connect.challenge", payload: { nonce: "qa-tool-disclosure" } });
      }, 0);
    }
    push(frame) {
      setTimeout(() => {
        if (this.readyState !== 1) return;
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
      }, 0);
    }
    send(data) {
      const request = JSON.parse(String(data));
      if (request.type !== "req") return;
      const { method, params, id } = request;
      // Fail closed with no side effects; never stub success for any mutation.
      if (method === "connect") {
        this.push({ type: "res", id, ok: true, payload: { type: "hello-ok", protocol: 4,
          policy: { tickIntervalMs: 600000 } } });
      } else if (Object.hasOwn(readonly, method)) {
        this.push({ type: "res", id, ok: true, payload: readonly[method](params) });
      } else {
        if (/\.(?:resolve|cancel|set|send|abort|delete|update|save|create|install|submit)(?:\.|$)/i.test(method)) {
          state.decisionAttempts += 1;
        }
        this.push({ type: "res", id, ok: false,
          error: { code: "unavailable", message: "read-only fixture" } });
      }
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }

  function assertLocal(u) {
    if (u.hostname !== location.hostname || u.port !== location.port) {
      throw new Error("fixture refused a non-local gateway endpoint");
    }
  }
  window.WebSocket = FixtureSocket;
  window.qaToolDisplayFixture = state;
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2",
};

function verifyNarrowDrawer(before, after) {
  assert.equal(before.shells, 1, "expected one inner split-mode shell");
  assert.equal(before.mode, "overlay", "390 scenario is not the native overlay layout");
  assert.equal(before.sidebars, 1, "expected one native sidebar region");
  assert.equal(after.shells, 1);
  assert.equal(after.mode, "overlay");
  assert.equal(after.sidebars, 1);
  assert.equal(after.sidebarOpen, false, "layout host still has sidebar-open");
  assert.equal(after.navExpanded, "false", "topbar still reports its drawer expanded");
  assert(after.hidden && after.displayNone && after.rects === 0, "sidebar still rendered over the actual tool card");
  assert.equal(after.trustedClicks, before.shown ? 1 : 0, "expected exactly one trusted nav click only for a shown drawer");
  assert(after.headerHit && after.titleHit, "native card header/title is still obstructed");
}

function narrowDrawerFixtureState(layout) {
  const root = layout.shadowRoot;
  const shells = [...root.querySelectorAll(".shell[data-split-mode]")];
  const sidebar = [...(shells[0]?.querySelectorAll(".stack-sidebar") ?? [])];
  const element = sidebar[0];
  const displayNone = element ? getComputedStyle(element).display === "none" : false;
  const rects = element?.getClientRects().length ?? -1;
  return {
    shells: shells.length, mode: shells[0]?.getAttribute("data-split-mode"),
    sidebars: sidebar.length, sidebarOpen: layout.hasAttribute("sidebar-open"),
    shown: !!element && !element.hidden && !displayNone && rects > 0,
    hidden: !!element?.hidden, displayNone, rects,
  };
}

async function readNativeHeaderHits(header) {
  // Check the target and every retargeting boundary, not just its local shadow tree:
  // the competing drawer is above a sibling stack in the shell.
  return header.evaluate((button) => {
    const title = button.querySelector(".title");
    const hit = (target) => {
      if (!target) return false;
      const b = target.getBoundingClientRect();
      const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
      if (b.width <= 0 || b.height <= 0 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
        return false;
      }
      let node = target;
      while (node) {
        const root = node.getRootNode();
        const front = root.elementFromPoint(x, y);
        if (!(front === node || node.contains(front))) return false;
        node = root.host;
      }
      return true;
    };
    return { headerHit: hit(button), titleHit: hit(title) };
  });
}

async function prepareNarrowDrawer(page, header) {
  const app = page.locator("metre-app");
  const layout = app.locator("metre-live-layout.live-shell");
  const nav = app.locator("metre-topbar").getByRole("button", { name: "切换侧边栏", exact: true });
  assert.equal(await layout.count(), 1, "expected one actual Metre live layout");
  assert.equal(await nav.count(), 1, "expected one actual topbar navigation button");
  const before = await layout.evaluate(narrowDrawerFixtureState);
  assert.equal(before.shells, 1);
  assert.equal(before.mode, "overlay");
  assert.equal(before.sidebars, 1);
  await nav.evaluate((button) => {
    window.qaToolDisplayFixture.trustedDrawerClicks = 0;
    button.addEventListener("click", (event) => {
      if (event.isTrusted) window.qaToolDisplayFixture.trustedDrawerClicks += 1;
    }, { capture: true });
  });
  if (before.shown) {
    assert.equal(await nav.getAttribute("aria-expanded"), "true", "shown drawer is not routed through actual topbar");
    await nav.click();
  }
  // Wait for closed CSS using the actual shell. The exact cardinality/hidden
  // attributes are checked again because Playwright 'hidden' alone allows detachment.
  const pane = layout.locator(".shell[data-split-mode='overlay'] .stack-sidebar");
  await pane.waitFor({ state: "hidden", timeout: 6000 });
  const after = {
    ...await layout.evaluate(narrowDrawerFixtureState),
    ...await readNativeHeaderHits(header),
    navExpanded: await nav.getAttribute("aria-expanded"),
    trustedClicks: await nav.evaluate(() => window.qaToolDisplayFixture.trustedDrawerClicks),
  };
  verifyNarrowDrawer(before, after);
  console.log(JSON.stringify({ narrowDrawer: { beforeShown:before.shown, trustedClicks:after.trustedClicks,
    shellMode:after.mode, sidebarHidden:after.hidden, sidebarDisplayNone:after.displayNone,
    sidebarRects:after.rects, headerHit:after.headerHit, titleHit:after.titleHit } }));
}

function selfTestNarrowDrawer() {
  const before = { shells:1, mode:"overlay", sidebars:1, shown:true };
  const after = { ...before, sidebarOpen:false, navExpanded:"false", hidden:true, displayNone:true,
    rects:0, trustedClicks:1, headerHit:true, titleHit:true };
  verifyNarrowDrawer(before, after);
  verifyNarrowDrawer({ ...before, shown:false }, { ...after, trustedClicks:0 });
  assert.throws(() => verifyNarrowDrawer(before, { ...after, shells:2 }));
  assert.throws(() => verifyNarrowDrawer(before, { ...after, mode:"dock" }));
  assert.throws(() => verifyNarrowDrawer(before, { ...after, sidebarOpen:true }));
  assert.throws(() => verifyNarrowDrawer(before, { ...after, rects:1 }));
  assert.throws(() => verifyNarrowDrawer(before, { ...after, trustedClicks:0 }));
  assert.throws(() => verifyNarrowDrawer(before, { ...after, titleHit:false }));
  console.log("tool-disclosure narrow drawer: 8/8 offline assertions");
}

async function run() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "this helper is hosted only; use --self-test offline");
  assert.equal(process.env.SHOTS_MODE, "bare", "only bare /metre/ is a valid target for this helper");
  assert.deepEqual(process.argv.slice(2, 3), ["--out"]);
  assert(process.argv.length === 4 && process.argv[3], "must provide only --out <dir>");

  const thisFile = fileURLToPath(import.meta.url);
  const repo = path.resolve(path.dirname(thisFile), "../..");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  const clean = git("status", "--porcelain=v1", "--untracked-files=all", "--", APP) === "";
  const pin = HEADS[head];
  assert(pin && pin.blob === git("hash-object", "--no-filters", TOOL_SOURCE) && clean, "wrong exact product pin/source");
  const appTree = git("rev-parse", head + ":" + APP);
  const helperHash = createHash("sha256").update(fs.readFileSync(thisFile)).digest("hex");
  console.log(JSON.stringify({ head, appTree, helperHash, node: process.version, mode: "bare" }));

  const dist = path.join(repo, "dist", "metre-web");
  execFileSync(process.execPath, [path.join(repo, "node_modules/vite/bin/vite.js"), "build"],
    { cwd: path.join(repo, APP), stdio: "inherit" });
  assert(fs.existsSync(path.join(dist, "index.html")), "expected fresh native Metre entry not found");
  const out = path.resolve(process.argv[3]);
  fs.mkdirSync(out, { recursive: true });

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://fixture");
    if (u.pathname === "/metre/control-ui-config.json") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ basePath: "/metre", metreWebEnabled: true }));
      return;
    }
    if (u.pathname === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    if (!u.pathname.startsWith("/metre/")) {
      res.writeHead(404).end();
      return;
    }
    const relative = decodeURIComponent(u.pathname.slice("/metre/".length)) || "index.html";
    const file = path.resolve(dist, relative);
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Content-Type", MIME[path.extname(file)] || "application/octet-stream");
    res.end(fs.readFileSync(file));
  });

  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = "http://127.0.0.1:" + server.address().port;
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    console.log("tool-disclosure-helper chromium " + browser.version());
    for (const scenario of [
      { width: 390, theme: "day", key1: "Enter", key2: "Space", keys: ["Enter", " "] },
      { width: 820, theme: "night", key1: "Space", key2: "Enter", keys: [" ", "Enter"] },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: scenario.width, height: 900 },
        serviceWorkers: "block", locale: "zh-CN", reducedMotion: "reduce",
        colorScheme: scenario.theme === "day" ? "light" : "dark", deviceScaleFactor: 1 });
      try {
        await ctx.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await ctx.addInitScript((theme) => localStorage.setItem("pk.metre.theme.mode", theme), scenario.theme);
        await ctx.addInitScript(installReadOnlyFixture, { sessionKey: SESSION, events: cards(SESSION) });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", () => errors.push("uncaught page error"));
        await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION),
          { waitUntil: "domcontentloaded", timeout: 30000 });

        // A real app-owned timeline item delivered via replay, not an independently mounted card.
        const host = page.locator("metre-app").locator("metre-turn-item").locator("metre-tool-card");
        const header = host.locator(".header");
        await header.waitFor({ state: "visible", timeout: 23000 });
        assert.equal(await host.count(), 1, "unexpected duplicate tool owner");
        if (scenario.width === 390) await prepareNarrowDrawer(page, header);
        await host.evaluate((node) => {
          const root = node.shadowRoot;
          const header = root.querySelector("button.header");
          window.qaToolDisplayFixture.keys = [];
          window.qaToolDisplayFixture.copyClicks = 0;
          header.addEventListener("keydown", (event) => {
            if (event.isTrusted) window.qaToolDisplayFixture.keys.push(event.key);
          });
          root.addEventListener("click", (event) => {
            if (event.composedPath().some((part) => part instanceof HTMLElement && part.classList.contains("copy"))) {
              window.qaToolDisplayFixture.copyClicks += 1;
            }
          });
        });
        const read = () => host.evaluate((node) => {
          const root = node.shadowRoot, head = root.querySelector(".header");
          const body = root.querySelector(".body"), card = root.querySelector(".card");
          const cr = card.getBoundingClientRect(), h = head.getBoundingClientRect();
          const b = body?.getBoundingClientRect();
          const controls = head.getAttribute("aria-controls");
          return {
            body: !!body, bodyId: body?.id, controls, expanded: head.getAttribute("aria-expanded"),
            title: head.querySelector(".title")?.textContent?.trim(),
            output: body?.querySelector("pre")?.textContent ?? "",
            association: Boolean(body && controls && root.getElementById(controls) === body
              && root.getElementById(body.getAttribute("aria-labelledby")) === head),
            belowSummary: Boolean(b && head.nextElementSibling === body && b.top >= h.bottom - 0.5),
            withinCard: Boolean(b && b.left >= cr.left - 0.5 && b.right <= cr.right + 0.5
              && b.width > 0 && b.height > 0),
            keys: [...window.qaToolDisplayFixture.keys], copyClicks: window.qaToolDisplayFixture.copyClicks,
            decisions: window.qaToolDisplayFixture.decisionAttempts,
            requestedFixture: window.qaToolDisplayFixture.requestedFixture,
            controlsOrder: [...root.querySelectorAll("button")].filter((button) =>
              button.getBoundingClientRect().width > 0 && getComputedStyle(button).visibility === "visible")
              .map((button) => button.className),
            headerFocused: root.activeElement === head,
          };
        });
        // The focus anchor merely establishes which card receives input. Enter/Space are
        // trusted Playwright keyboard events, exercising native button activation.
        await header.focus();
        verifyState(await read(), pin.candidate, false, []);
        await page.keyboard.press(scenario.key1);
        await host.locator(".body").waitFor({ state:"visible" });
        const open = await read();
        verifyState(open, pin.candidate, true, scenario.keys.slice(0,1));
        if (scenario.width === 390) {
          assert.deepEqual(await readNativeHeaderHits(header), { headerHit:true, titleHit:true }, "open header obscured");
        }
        const name = "metre-tool-disclosure-" + scenario.width + "-" + scenario.theme;
        await host.screenshot({ path:path.join(out, name+"-open.png"), animations:"disabled" });
        await page.keyboard.press(scenario.key2);
        await host.locator(".body").waitFor({ state:"detached" });
        verifyState(await read(), pin.candidate, false, scenario.keys, open.bodyId);
        if (scenario.width === 390) {
          assert.deepEqual(await readNativeHeaderHits(header), { headerHit:true, titleHit:true }, "folded header obscured");
        }
        assert.deepEqual(errors, []);
        await host.screenshot({ path:path.join(out, name+"-folded.png"), animations:"disabled" });
        console.log(JSON.stringify({width:scenario.width, theme:scenario.theme,
          keys:scenario.keys, replayOwnsCard:true, orderedControls:true, bodyBelowHeader:true,
          foldedRelation:pin.candidate ? "absent" : "stock-dangling", decisionAttempts:0, copyClicks:0}));
      } finally {
        await ctx.close();
      }
    }
  } finally {
    if (browser) await browser.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
}

if (process.argv.includes("--self-test")) {
  selfTest();
  selfTestNarrowDrawer();
} else await run();
