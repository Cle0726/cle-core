#!/usr/bin/env node
// Hosted-only read-only acceptance for the standalone /metre/ native approval queue.
// Two pinned product heads, same immutable helper. Nothing is executed or decided.
// The localhost gateway is synthetic; this is not a gateway/authentication test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HEADS = {
  "05eda62974a1c08b5de0fec0365a1993d1d6f472": { candidate: false, blob: "8349370fd979f74b885d34918ef375e0db316869" },
  "39aa6d434ac81b5e3c1b54c2cefe3d02117be4f1": { candidate: true, blob: "71a02fe5b23ba7a096620908fbdadf16557c717c" },
};
const APP = "apps/metre-web";
const APPROVAL = APP + "/src/components/approval/metre-approval-modal.ts";
const SESSION = "agent:metre:qa-approved-display";
const CMD_A = "echo fixture-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const CMD_B = "echo fixture-b";
const PRIMARY = "echo fixture-primary";
const WITHHELD = ["echo fixture-foreign", "SYNTHETIC_HIDDEN_ENV", "SYNTHETIC_HIDDEN_ARGV"];
const ROLE_LABELS = ["拒绝", "允许"];

function expectedRows(reverse) {
  return reverse ? [CMD_B, CMD_A, ""] : [CMD_A, CMD_B, ""];
}
function verifyObservation({ rows, visible, primary, decisionAttempts, requestedFixture }, candidate, reverse) {
  assert(requestedFixture, "stock controller never read the fixture's session pending list");
  assert.equal(primary, PRIMARY, "primary command changed");
  assert.equal(decisionAttempts, 0, "unexpected action or mutation RPC");
  assert.equal(rows.length, 3, "expected exactly 3 rendered queue rows");
  for (const withheld of WITHHELD) {
    assert(!visible.includes(withheld), "unmarked or raw fixture field became visible");
  }
  const expected = candidate ? expectedRows(reverse) : ["", "", ""];
  const ids = [];
  rows.forEach((row, index) => {
    assert.equal(row.command, expected[index]);
    assert(row.inDialog, "row goes beyond dialog horizontally");
    assert.deepEqual(row.buttons.map((button) => button.name), ROLE_LABELS);
    for (const button of row.buttons) {
      assert.equal(button.description, expected[index]);
      if (expected[index]) {
        assert(row.id && row.id === button.id && button.sameRow, "broken local ARIA association");
      } else {
        assert.equal(button.id, "", "unexpected association to hidden or legacy row");
      }
    }
    if (expected[index]) {
      ids.push(row.id);
      assert(row.previewInRow && row.noHorizontalOverflow, "command preview clips or overflows");
    }
  });
  assert.equal(new Set(ids).size, ids.length, "command description id reused");
}

function verifyPin(head, blob, clean) {
  const pin = HEADS[head];
  assert(pin, "unexpected product HEAD");
  assert.equal(blob, pin.blob, "unexpected exact approval source");
  assert(clean, "untracked or modified files in the app could change mocked behavior");
  return pin;
}

function selfTest() {
  const makeRows = (commands) => commands.map((command, index) => {
    const id = command ? "local-" + index : "";
    return { command, id, inDialog: true, previewInRow: true, noHorizontalOverflow: true,
      buttons: ROLE_LABELS.map((name) => ({ name, id, sameRow: !!command, description: command })) };
  });
  const good = { rows: makeRows([CMD_A, CMD_B, ""]), visible: "fixture only",
    primary: PRIMARY, decisionAttempts: 0, requestedFixture: true };
  verifyObservation(good, true, false);
  verifyObservation({ ...good, rows: makeRows([CMD_B, CMD_A, ""]) }, true, true);
  verifyObservation({ ...good, rows: makeRows(["", "", ""]) }, false, false);
  assert.throws(() => verifyObservation(good, false, false));
  assert.throws(() => verifyObservation({ ...good, visible: WITHHELD[1] }, true, false));
  assert.throws(() => verifyObservation({ ...good, decisionAttempts: 1 }, true, false));
  assert.throws(() => verifyObservation({ ...good, requestedFixture: false }, true, false));
  assert.throws(() => verifyObservation({ ...good, rows: makeRows([CMD_B, CMD_A, ""]) }, true, false));
  const head = Object.keys(HEADS)[1];
  assert(verifyPin(head, HEADS[head].blob, true).candidate);
  assert.throws(() => verifyPin(head, HEADS[head].blob, false));
  assert.throws(() => verifyPin(head, "wrong-blob", true));
  console.log("approval-helper self-test: 11/11 offline structural and pin checks");
}

function pendingRows(threadId, reverse) {
  const now = Date.now();
  const row = (id, command, offset, marked = true) => ({
    id, threadId, source: "exec_approval", state: "pending", createdAt: now + offset,
    payload: marked
      ? { approvalKind: "exec", approvalId: id, command,
          env: "SYNTHETIC_HIDDEN_ENV", argv: ["SYNTHETIC_HIDDEN_ARGV"] }
      : { command },
  });
  return [
    row("qa-primary", PRIMARY, 1),
    row("qa-a", CMD_A, reverse ? 3 : 2),
    row("qa-b", CMD_B, reverse ? 2 : 3),
    row("qa-unmarked", WITHHELD[0], 4, false),
  ];
}

// Playwright serializes this function; the actual app imports and boot code are unmodified.
function installReadOnlyFixture({ sessionKey, rows }) {
  const now = Date.now();
  const state = { decisionAttempts: 0, requestedFixture: false };
  const readonly = {
    "sessions.list": () => ({ sessions: [
      { key: sessionKey, label: "Approval display fixture", updatedAt: now, hasActiveRun: false },
    ] }),
    "chat.history": () => ({ sessionKey, messages: [] }),
    "thread.events.replay": (p) => ({
      threadId: p?.threadId ?? sessionKey, mode: "snapshot", events: [], lastSequence: 0,
      synchronized: true,
    }),
    "thread.pending.list": (p) => {
      const requested = p?.threadId === sessionKey && p?.includeDescendants === true;
      state.requestedFixture ||= requested;
      return { threadId: p?.threadId ?? sessionKey, pending: requested ? rows : [], descendants: [] };
    },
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
        this.push({ type: "event", event: "connect.challenge", payload: { nonce: "qa-approval-display" } });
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
  window.qaApprovalFixture = state;
}

const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2",
};

async function readObservation({ ctx, page, modal }) {
  const observed = await modal.evaluate((host) => {
    const root = host.shadowRoot;
    const dialog = root.querySelector("dialog");
    const rows = [...root.querySelectorAll(".approval-queue-row")];
    const within = (outer, inner) => {
      const a = outer.getBoundingClientRect(), b = inner.getBoundingClientRect();
      return a.left <= b.left + 0.5 && b.right <= a.right + 0.5 && b.width > 0;
    };
    return {
      primary: dialog.querySelector(".approval-card__body")?.textContent?.trim() ?? "",
      visible: dialog.innerText,
      decisionAttempts: window.qaApprovalFixture.decisionAttempts,
      requestedFixture: window.qaApprovalFixture.requestedFixture,
      rows: rows.map((row) => {
        const cmd = row.querySelector(".approval-queue-row__command");
        return {
          command: cmd?.textContent?.trim() ?? "", id: cmd?.id ?? "",
          inDialog: within(dialog, row), previewInRow: !!cmd && within(row, cmd),
          noHorizontalOverflow: !!cmd && cmd.scrollWidth <= cmd.clientWidth + 1,
          buttons: [...row.querySelectorAll("button")].map((button) => {
            const id = button.getAttribute("aria-describedby") ?? "";
            return { id, sameRow: !!cmd && root.getElementById(id) === cmd };
          }),
        };
      }),
    };
  });
  const cdp = await ctx.newCDPSession(page);
  for (let i = 0; i < observed.rows.length; ++i) {
    for (let k = 0; k < observed.rows[i].buttons.length; ++k) {
      const expression = "document.querySelector('metre-app').shadowRoot"
        + ".querySelector('metre-approval-modal').shadowRoot.querySelectorAll('.approval-queue-row')["
        + i + "].querySelectorAll('button')[" + k + "]";
      const remote = await cdp.send("Runtime.evaluate", { expression });
      assert(remote.result.objectId, "approval button not addressable");
      const ax = await cdp.send("Accessibility.getPartialAXTree", {
        objectId: remote.result.objectId, fetchRelatives: false,
      });
      const button = ax.nodes.find((node) => node.role?.value === "button" && !node.ignored);
      assert(button, "button missing from Chromium accessibility tree");
      observed.rows[i].buttons[k].name = button.name?.value ?? "";
      observed.rows[i].buttons[k].description = button.description?.value ?? "";
      await cdp.send("Runtime.releaseObject", { objectId: remote.result.objectId });
    }
  }
  await cdp.detach();
  return observed;
}

function verifyWheel(before, after, candidate) {
  assert.equal(before.scroll, 0, "queue start is not at its top");
  assert.equal(before.wheels, 0, "fixture saw a wheel before capture");
  assert(after.wheels > before.wheels, "no trusted wheel crossed the real queue");
  assert.deepEqual(after.outer, before.outer, "an outer scroll position changed");
  assert.equal(after.range, before.range, "scroll changed fixture geometry");
  assert(after.lastFullyVisible, "final queue row is still clipped");
  assert.deepEqual(after.lastButtonsHit, [true, true], "final buttons are not actual pointer targets");
  if (candidate) {
    assert(before.range > 0 && !before.lastFullyVisible, "390 candidate did not start with an overflowing queue");
    assert(after.scroll > 0 && after.range - after.scroll <= 1, "trusted wheel did not reach the queue bottom");
  } else {
    assert.equal(before.range, 0, "390 stock queue unexpectedly overflowed");
    assert(before.lastFullyVisible, "stock final row should be visible without scrolling");
    assert.equal(after.scroll, 0, "stock queue unexpectedly scrolled");
  }
}

function selfTestWheel() {
  const top = { scroll:0, range:34, wheels:0, outer:[[0,0]], lastFullyVisible:false,
    lastButtonsHit:[false,false] };
  const bottom = { ...top, scroll:34, wheels:1, lastFullyVisible:true, lastButtonsHit:[true,true] };
  verifyWheel(top, bottom, true);
  const stock = { ...top, range:0, lastFullyVisible:true, lastButtonsHit:[true,true] };
  verifyWheel(stock, { ...stock, wheels:1 }, false);
  assert.throws(() => verifyWheel(top, { ...bottom, wheels:0 }, true));
  assert.throws(() => verifyWheel(top, { ...bottom, outer:[[0,1]] }, true));
  assert.throws(() => verifyWheel(top, { ...bottom, lastButtonsHit:[true,false] }, true));
  assert.throws(() => verifyWheel(top, { ...bottom, lastFullyVisible:false }, true));
  assert.throws(() => verifyWheel(top, { ...bottom, scroll:9 }, true));
  assert.throws(() => verifyWheel({ ...top, lastFullyVisible:true }, bottom, true));
  console.log("approval-wheel self-test: 8/8 offline geometry and gesture checks");
}

function readQueueWheelState(pane) {
  const root = pane.getRootNode();
  const modal = root.host;
  const appRoot = modal.getRootNode();
  const app = appRoot.host;
  const row = pane.querySelector(".approval-queue-row:last-child");
  const box = pane.getBoundingClientRect(), rowBox = row.getBoundingClientRect();
  const visible = {
    left: box.left + pane.clientLeft, top: box.top + pane.clientTop,
    right: box.left + pane.clientLeft + pane.clientWidth,
    bottom: box.top + pane.clientTop + pane.clientHeight,
  };
  const outer = [[window.scrollX, window.scrollY], [
    document.scrollingElement.scrollLeft, document.scrollingElement.scrollTop,
  ]];
  for (let node = pane.parentElement; node;) {
    outer.push([node.scrollLeft, node.scrollTop]);
    node = node.parentElement ?? node.getRootNode().host;
  }
  const lastButtonsHit = [...row.querySelectorAll("button")].map((button) => {
    const b = button.getBoundingClientRect();
    const x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
    return x >= visible.left && x <= visible.right && y >= visible.top && y <= visible.bottom
      && document.elementFromPoint(x, y) === app
      && appRoot.elementFromPoint(x, y) === modal
      && button.contains(root.elementFromPoint(x, y));
  });
  return {
    scroll: pane.scrollTop, range: Math.max(0, pane.scrollHeight - pane.clientHeight),
    wheels: window.qaApprovalFixture.trustedWheels ?? 0, outer,
    lastFullyVisible: rowBox.width > 0 && rowBox.height > 0
      && rowBox.left >= visible.left - 0.5 && rowBox.right <= visible.right + 0.5
      && rowBox.top >= visible.top - 0.5 && rowBox.bottom <= visible.bottom + 0.5,
    lastButtonsHit,
  };
}

async function exerciseNarrowWheel({ ctx, page, modal, candidate, reverse, out }) {
  const pane = modal.locator(".approval-queue-rest");
  await pane.evaluate((node) => {
    window.qaApprovalFixture.trustedWheels = 0;
    node.addEventListener("wheel", (event) => {
      if (event.isTrusted) window.qaApprovalFixture.trustedWheels += 1;
    }, { passive: true });
  });
  const before = await pane.evaluate(readQueueWheelState);
  const anchor = await pane.evaluate((node) => {
    const b = node.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + Math.min(36, b.height / 2) };
  });
  await page.mouse.move(anchor.x, anchor.y);
  // A real Playwright mouse wheel only. No scrolling DOM assignments,
  // focus changes, clicks, approval decision or expected policy changes.
  await page.mouse.wheel(0, Math.max(120, before.range + 12));
  await page.waitForFunction((mustMove) => {
    const pane = document.querySelector("metre-app").shadowRoot
      .querySelector("metre-approval-modal").shadowRoot.querySelector(".approval-queue-rest");
    return window.qaApprovalFixture.trustedWheels > 0 &&
      (!mustMove || (pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 1));
  }, candidate, { timeout: 5000 });
  const after = await pane.evaluate(readQueueWheelState);
  verifyWheel(before, after, candidate);
  const observed = await readObservation({ ctx, page, modal });
  verifyObservation(observed, candidate, reverse);
  await modal.locator("dialog").screenshot({
    path: path.join(out, "approval-queue-390-day-bottom.png"), animations: "disabled",
  });
  assert.deepEqual(await pane.evaluate(readQueueWheelState), after, "bottom capture moved the queue or altered its targets");
  console.log(JSON.stringify({ wheel: { trusted: after.wheels, from: before.scroll, to: after.scroll,
    range: after.range, finalRowFullyVisible: after.lastFullyVisible, buttonsHit: after.lastButtonsHit,
    outerUnchanged: true, candidatesOwnCommands: candidate }, decisionAttempts: observed.decisionAttempts }));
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
  const pin = verifyPin(head, git("hash-object", "--no-filters", APPROVAL), clean);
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
    console.log("approval-helper chromium " + browser.version());
    for (const scenario of [
      { width: 390, theme: "day", reverse: false },
      { width: 820, theme: "night", reverse: true },
    ]) {
      const ctx = await browser.newContext({ viewport: { width: scenario.width, height: 900 },
        serviceWorkers: "block", locale: "zh-CN", reducedMotion: "reduce",
        colorScheme: scenario.theme === "day" ? "light" : "dark", deviceScaleFactor: 1 });
      try {
        await ctx.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await ctx.addInitScript((theme) => localStorage.setItem("pk.metre.theme.mode", theme), scenario.theme);
        await ctx.addInitScript(installReadOnlyFixture, {
          sessionKey: SESSION, rows: pendingRows(SESSION, scenario.reverse),
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on("pageerror", () => errors.push("uncaught page error"));
        await page.goto(origin + "/metre/?session=" + encodeURIComponent(SESSION),
          { waitUntil: "domcontentloaded", timeout: 30000 });
        const modal = page.locator("metre-app").locator("metre-approval-modal");
        await modal.locator('dialog[open] .approval-queue-row').nth(2)
          .waitFor({ state: "visible", timeout: 23000 });

        const observed = await readObservation({ ctx, page, modal });
        assert.deepEqual(errors, []);
        verifyObservation(observed, pin.candidate, scenario.reverse);
        await modal.locator("dialog").screenshot({
          path: path.join(out, "approval-queue-" + scenario.width + "-" + scenario.theme + ".png"),
          animations: "disabled",
        });
        if (scenario.width === 390) {
          await exerciseNarrowWheel({ ctx, page, modal, candidate: pin.candidate, reverse: scenario.reverse, out });
          assert.deepEqual(errors, []);
        }
        console.log(JSON.stringify({ fixture: scenario, rows: observed.rows.length, decisionAttempts: 0 }));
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
  selfTestWheel();
} else {
  await run();
}
