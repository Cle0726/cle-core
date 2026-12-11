import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STOCK = "93563e0ebfb7553d97d94313aa8075ef02ff9100";
const PATCHED = "64ee54ce522dc6faaab383b9c5a176a6d9c2d115";
const SELECTED = "agent:metre:provider-reconnect-fixture";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Browser-local synthetic data only; no real WebSocket, provider, login, or permissions changes. */
export function installProviderReconnectSocket({ origin, selectedKey, theme }) {
  let time = Date.UTC(2026, 0, 5);
  Date.now = () => time;
  window.localStorage.setItem("pk.metre.theme.mode", theme);
  const state = {
    socket: null,
    handshakes: 0,
    catalogReads: 0,
    approvalReads: 0,
    lastReleased: null,
    held: null,
    remote: "ready",
    hold: false,
    blocked: [],
  };
  const catalog = (status) => ({
    items: [{ provider: "codex", status, available: status === "ready", models: [] }],
  });
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: selectedKey, label: "合成会话", updatedAt: time }],
    }),
    "chat.history": () => ({
      sessionKey: selectedKey,
      messages: [
        {
          id: "known",
          role: "user",
          content: [{ type: "text", text: "合成会话：检查引擎状态" }],
          timestamp: time - 500,
        },
      ],
    }),
    "thread.events.replay": (p) => ({
      threadId: p.threadId,
      mode: "snapshot",
      events: [],
      lastSequence: 0,
      synchronized: true,
    }),
    "thread.pending.list": (p) => ({ threadId: p.threadId, pending: [], descendants: [] }),
    "thread.background.list": (p) => ({ threadId: p.threadId, jobs: [] }),
    "metre.board.snapshot": () => ({
      generatedAt: time,
      voices: [],
      pending: [],
      rawCount: 0,
      lastSequence: 0,
    }),
    "pinkie.guard.metreStatus": () => ({
      configured: false,
      required: false,
      locked: false,
      unlocked: true,
      lockedUntil: 0,
    }),
    "agents.bridge.getSession": () => ({ session: null }),
    "exec.approvals.get": () => {
      state.approvalReads += 1;
      return {
        exists: true,
        hash: "qa-only",
        file: {
          version: 1,
          defaults: { security: "allowlist", ask: "on-miss" },
          agents: { metre: { allowlist: [] } },
        },
      };
    },
  };

  class MockSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;

    constructor(url) {
      super();
      const parsed = new URL(url);
      if (parsed.protocol !== "ws:" || "http://" + parsed.host !== origin) {
        state.blocked.push("external WebSocket");
        throw new Error("Unexpected WebSocket origin (fixture only)");
      }
      state.socket = this;
      setTimeout(() => {
        if (this.readyState === 0) {
          this.readyState = 1;
          this.dispatchEvent(new Event("open"));
          this.push({
            type: "event",
            event: "connect.challenge",
            payload: { nonce: "provider-fixture" },
          });
        }
      }, 0);
    }

    push(frame) {
      setTimeout(() => {
        if (this.readyState === 1) {
          this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
        }
      }, 0);
    }

    respond(id, payload) {
      this.push({ type: "res", id, ok: true, payload });
    }

    send(raw) {
      const frame = JSON.parse(String(raw));
      if (frame.type !== "req") {
        return;
      }
      const { id, method, params } = frame;
      if (method === "connect") {
        if (params?.auth) {
          state.blocked.push("credential-bearing connect");
          this.close();
          return;
        }
        state.handshakes += 1;
        this.respond(id, { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } });
      } else if (method === "agents.bridge.catalog") {
        state.catalogReads += 1;
        if (state.hold) {
          if (state.held) {
            state.blocked.push("duplicate catalog in flight");
            throw new Error("Unexpected duplicate catalog request");
          }
          state.held = { socket: this, id, status: state.remote };
        } else {
          state.lastReleased = state.remote;
          this.respond(id, catalog(state.remote));
        }
      } else if (Object.hasOwn(reads, method)) {
        this.respond(id, reads[method](params ?? {}));
      } else {
        // No unknown operation reaches any implementation. Track action routes separately and fail the capture.
        if (
          /(?:^|\.)(?:send|sendTurn|start|stop|abort|patch|delete|set|resolve|cancel|write|install|unlock|lock|configure)(?:\.|$)/.test(
            method,
          )
        ) {
          state.blocked.push(method);
        }
        this.push({
          type: "res",
          id,
          ok: false,
          error: { code: "unavailable", message: "Synthetic read not supplied" },
        });
      }
    }

    close() {
      if (this.readyState !== 3) {
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    }
  }

  window.WebSocket = MockSocket;
  window.providerReconnectFixture = {
    status() {
      return {
        handshakes: state.handshakes,
        catalogReads: state.catalogReads,
        approvalReads: state.approvalReads,
        lastReleased: state.lastReleased,
        waiting: Boolean(state.held),
        blocked: [...state.blocked],
      };
    },
    disconnect(nextStatus) {
      if (state.held || !state.socket || state.socket.readyState !== 1) {
        throw new Error("Fixture cannot disconnect now");
      }
      time += 2000; // intentionally remains within production's 30 s catalog TTL
      state.remote = nextStatus;
      state.hold = true;
      state.socket.close();
    },
    releaseCatalog() {
      if (!state.held || state.held.socket !== state.socket) {
        throw new Error("No current synthetic catalog response to release");
      }
      const { socket, id, status } = state.held;
      state.held = null;
      state.hold = false;
      state.lastReleased = status;
      socket.respond(id, catalog(status));
    },
  };
}

const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
};
async function main() {
  if (process.env.GITHUB_ACTIONS !== "true") {
    throw new Error("This browser capture only runs in the reviewed hosted PR-shots workflow");
  }
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  const phase = head === PATCHED ? "candidate" : head === STOCK ? "baseline" : null;
  assert.ok(phase, "Exact stock or candidate commit required");
  const requestOut = process.argv.indexOf("--out");
  const out = path.resolve(requestOut === -1 ? "pr-shots" : process.argv[requestOut + 1]);
  fs.mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, [path.join(repoRoot, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: path.join(repoRoot, "apps/metre-web"),
    stdio: "inherit",
  });
  const dist = path.join(repoRoot, "dist/metre-web");
  assert.ok(fs.existsSync(path.join(dist, "index.html")));
  const localServer = http.createServer((req, res) => {
    const url = new URL(req.url, "http://fixture.invalid");
    if (req.method !== "GET") {
      res.writeHead(405).end();
      return;
    }
    if (url.pathname === "/metre/control-ui-config.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ basePath: "/metre", metreWebEnabled: true }));
      return;
    }
    if (!url.pathname.startsWith("/metre/")) {
      res.writeHead(404).end();
      return;
    }
    const rel = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
    const asset = path.resolve(dist, rel);
    if (
      !asset.startsWith(dist + path.sep) ||
      !fs.existsSync(asset) ||
      !fs.statSync(asset).isFile()
    ) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": mime[path.extname(asset)] ?? "application/octet-stream" });
    res.end(fs.readFileSync(asset));
  });
  await new Promise((resolve, reject) => {
    localServer.once("error", reject);
    localServer.listen(0, "127.0.0.1", resolve);
  });
  let browser;
  try {
    const origin = "http://127.0.0.1:" + localServer.address().port;
    const { chromium } = await import("playwright");
    browser = await chromium.launch({ headless: true });
    for (const theme of ["day", "night"]) {
      const context = await browser.newContext({
        viewport: { width: 820, height: 1180 },
        locale: "zh-CN",
        serviceWorkers: "block",
        colorScheme: theme === "night" ? "dark" : "light",
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        const unexpected = [];
        const outside = [];
        page.on("pageerror", (error) => unexpected.push(error.message));
        await page.route("**/*", async (route) => {
          if (new URL(route.request().url()).origin !== origin) {
            outside.push("blocked non-fixture HTTP resource");
            await route.abort();
            return;
          }
          await route.continue();
        });
        await page.addInitScript(installProviderReconnectSocket, {
          origin,
          selectedKey: SELECTED,
          theme,
        });
        await page.goto(origin + "/metre/?session=" + encodeURIComponent(SELECTED), {
          waitUntil: "domcontentloaded",
        });
        const status = () => page.evaluate(() => window.providerReconnectFixture.status());
        const waitCounts = (helloTarget, readTarget, heldTarget) =>
          page.waitForFunction(
            ({ hello, read, held }) => {
              const s = window.providerReconnectFixture.status();
              return s.handshakes === hello && s.catalogReads === read && s.waiting === held;
            },
            { hello: helloTarget, read: readTarget, held: heldTarget },
            { timeout: 8000 },
          );
        const appConnection = (value) =>
          page.waitForFunction(
            (v) => document.querySelector("metre-app")?.model?.connection === v,
            value,
            { timeout: 8000 },
          );
        const menu = page.locator("metre-engine-menu");
        const opener = menu.locator("button.trigger").first();
        const row = menu.getByRole("menuitemradio", { name: "外部引擎 1" });
        async function snapshot(label, disabled) {
          if (!(await row.isVisible())) {
            await opener.click();
          }
          await row.waitFor({ state: "visible" });
          assert.equal(await row.isDisabled(), disabled);
          assert.equal(await row.getAttribute("aria-disabled"), String(disabled));
          await page.waitForFunction(
            () => window.providerReconnectFixture.status().approvalReads > 0,
          );
          assert.equal(
            await page.locator("metre-app .live-error-banner").count(),
            0,
            "A runtime error banner covers the provider screenshot",
          );
          await page.screenshot({
            path: path.join(out, `provider-reconnect-${phase}-820-${theme}-${label}.png`),
          });
        }
        await appConnection("connected");
        await waitCounts(1, 1, false);
        await snapshot("initial", false);

        await page.evaluate(() => window.providerReconnectFixture.disconnect("not_logged_in"));
        await appConnection("reconnecting");
        const send = page
          .locator("metre-composer-bar")
          .getByRole("button", { name: "发送", exact: true });
        assert.equal(await send.isDisabled(), true);
        await appConnection("connected");
        const hold = phase === "candidate";
        await waitCounts(2, hold ? 2 : 1, hold);
        const beforeAnswer = await status();
        assert.equal(beforeAnswer.lastReleased, "ready");
        assert.deepEqual(beforeAnswer.blocked, []);
        // The old menu row is purely a display reference while the mock holds the fresh answer;
        // the patch does NOT alter interim enablement. No action/selection is attempted here.
        if (hold) {
          await page.evaluate(() => window.providerReconnectFixture.releaseCatalog());
          await page.waitForFunction(() => {
            const targetMenu = document
              .querySelector("metre-app")
              ?.shadowRoot?.querySelector("metre-engine-menu");
            return targetMenu?.menuState?.engines.some(
              (engine) => engine.kind === "external-adapter" && !engine.available,
            );
          });
          await snapshot("fresh-needs-login", true);
          assert.match(await row.getAttribute("title"), /先登录/);
        } else {
          await snapshot("stale-still-available", false);
        }
        await page.evaluate(() => window.providerReconnectFixture.disconnect("ready"));
        await appConnection("reconnecting");
        await appConnection("connected");
        await waitCounts(3, hold ? 3 : 1, hold);
        if (hold) {
          assert.equal((await status()).lastReleased, "not_logged_in");
          await page.evaluate(() => window.providerReconnectFixture.releaseCatalog());
          await page.waitForFunction(() => {
            const targetMenu = document
              .querySelector("metre-app")
              ?.shadowRoot?.querySelector("metre-engine-menu");
            return targetMenu?.menuState?.engines.some(
              (engine) => engine.kind === "external-adapter" && engine.available,
            );
          });
        }
        await snapshot("recovered", false);
        assert.deepEqual((await status()).blocked, []);
        assert.deepEqual(outside, []);
        assert.deepEqual(unexpected, []);
        assert.equal(
          await page.locator("metre-app .live-error-banner").count(),
          0,
          "No runtime banner after the recovery check",
        );
        console.log(
          JSON.stringify({
            head,
            phase,
            theme,
            catalogReads: (await status()).catalogReads,
            network: "fixture-only",
          }),
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    await new Promise((resolve) => {
      localServer.close(resolve);
    });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
