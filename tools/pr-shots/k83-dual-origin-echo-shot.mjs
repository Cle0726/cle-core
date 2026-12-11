import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STOCK = "167c24a930ff301a14a9f35df3eb8fd4a1998b21";
const CANDIDATE = "4e64609014f1d6b0de1b19df484390deb825db21";
const ORIGIN = "https://metre-echo-fixture.invalid";
const THREAD = "agent:metre:dual-origin-echo-fixture";
const TEXT = "两份同样的测试回复";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function installEchoFixture({ origin, thread, text }) {
  const at = Date.UTC(2026, 0, 5);
  Date.now = () => at;
  const state = { socket: null, blocked: [], hello: 0, histories: 0, replays: 0, approvalReads: 0 };
  const log = [];
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: thread, label: "合成会话", updatedAt: at }],
    }),
    "chat.history": () => {
      state.histories += 1;
      return { sessionKey: thread, messages: [] };
    },
    "thread.events.replay": (p) => {
      state.replays += 1;
      return {
        threadId: thread,
        mode: p.afterSequence === undefined ? "snapshot" : "delta",
        events: log.filter((row) => row.sequence > (p.afterSequence ?? 0)),
        lastSequence: log.at(-1)?.sequence ?? 0,
        synchronized: true,
      };
    },
    "thread.pending.list": (p) => ({ threadId: p.threadId, pending: [], descendants: [] }),
    "thread.background.list": (p) => ({ threadId: p.threadId, jobs: [] }),
    "metre.board.snapshot": () => ({
      generatedAt: at,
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
    "agents.bridge.catalog": () => ({ items: [] }),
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
  class FixtureSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    constructor(url) {
      super();
      const parsed = new URL(url);
      if (parsed.protocol !== "wss:" || "https://" + parsed.host !== origin) {
        state.blocked.push("external WebSocket");
        throw new Error("Fixture disallows real sockets");
      }
      state.socket = this;
      setTimeout(() => {
        if (this.readyState === 0) {
          this.readyState = 1;
          this.dispatchEvent(new Event("open"));
          this.push({
            type: "event",
            event: "connect.challenge",
            payload: { nonce: "dual-view-fixture" },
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
    send(raw) {
      const { type, id, method, params } = JSON.parse(String(raw));
      if (type !== "req") {
        return;
      }
      if (method === "connect") {
        if (params?.auth) {
          state.blocked.push("credential-bearing connect");
          this.close();
          return;
        }
        state.hello += 1;
        this.push({
          type: "res",
          id,
          ok: true,
          payload: { type: "hello-ok", protocol: 4, policy: { tickIntervalMs: 600000 } },
        });
      } else if (Object.hasOwn(reads, method)) {
        this.push({ type: "res", id, ok: true, payload: reads[method](params ?? {}) });
      } else {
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

  window.WebSocket = FixtureSocket;
  window.echoFixture = {
    status() {
      return {
        blocked: [...state.blocked],
        hello: state.hello,
        histories: state.histories,
        replays: state.replays,
        approvalReads: state.approvalReads,
      };
    },
    accept(sequence, key) {
      if (sequence !== log.length + 1 || !state.socket || state.socket.readyState !== 1) {
        throw new Error("Unexpected fixture event sequence");
      }
      const row = {
        sequence,
        threadId: thread,
        kind: "user_message",
        at: at + sequence,
        commandId: key,
        payload: { role: "user", text, messageId: key + ":user" },
      };
      log.push(row);
      state.socket.push({ type: "event", event: "thread.event", payload: row });
    },
  };
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
};

async function main() {
  if (process.env.GITHUB_ACTIONS !== "true") {
    throw new Error("Only the reviewed hosted PR-shots workflow may run this browser probe");
  }
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  const phase = head === CANDIDATE ? "candidate" : head === STOCK ? "baseline" : null;
  assert.ok(phase, "Exact stock or candidate commit required");
  const outputArg = process.argv.indexOf("--out");
  const out = path.resolve(outputArg === -1 ? "pr-shots" : process.argv[outputArg + 1]);
  fs.mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, [path.join(repoRoot, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: path.join(repoRoot, "apps/metre-web"),
    stdio: "inherit",
  });
  const dist = path.join(repoRoot, "dist/metre-web");
  assert.ok(fs.existsSync(path.join(dist, "index.html")));
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-background-networking"],
  });
  try {
    const pages = [];
    for (const role of ["active", "passive"]) {
      const context = await browser.newContext({
        viewport: { width: 820, height: 1000 },
        locale: "zh-CN",
        serviceWorkers: "block",
        colorScheme: "light",
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const outside = [];
      const runtimeErrors = [];
      page.on("pageerror", (error) => runtimeErrors.push(error.message));
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (
          url.origin !== ORIGIN ||
          request.method() !== "GET" ||
          !url.pathname.startsWith("/metre/")
        ) {
          outside.push("non-fixture HTTP request");
          await route.abort();
          return;
        }
        if (url.pathname === "/metre/control-ui-config.json") {
          await route.fulfill({ json: { basePath: "/metre", metreWebEnabled: true } });
          return;
        }
        const rel = decodeURIComponent(url.pathname.slice("/metre/".length)) || "index.html";
        const asset = path.resolve(dist, rel);
        if (
          !asset.startsWith(dist + path.sep) ||
          !fs.existsSync(asset) ||
          !fs.statSync(asset).isFile()
        ) {
          await route.fulfill({ status: 404, body: "" });
          return;
        }
        // Host no server; fulfill all local static GETs in the browser interception only.
        await route.fulfill({
          contentType: mime[path.extname(asset)] ?? "application/octet-stream",
          body: fs.readFileSync(asset),
        });
      });
      await page.addInitScript(installEchoFixture, { origin: ORIGIN, thread: THREAD, text: TEXT });
      await page.goto(ORIGIN + "/metre/?session=" + encodeURIComponent(THREAD));
      await page.waitForFunction((key) => {
        const app = document.querySelector("metre-app");
        const stats = window.echoFixture.status();
        return (
          app?.model?.connection === "connected" &&
          app?.model?.selectedKey === key &&
          stats.hello === 1 &&
          stats.histories > 0 &&
          stats.replays > 0 &&
          stats.approvalReads > 0
        );
      }, THREAD);
      pages.push({ role, page, outside, runtimeErrors });
    }
    const [active, passive] = pages;
    async function requireRows(info, pending, committed) {
      const wanted = { pending, committed, text: TEXT };
      const state = await info.page.waitForFunction((expected) => {
        const app = document.querySelector("metre-app");
        const timeline = app?.shadowRoot?.querySelector("metre-timeline");
        if (!timeline?.shadowRoot) {
          return false;
        }
        const view = Array.from(timeline.shadowRoot.querySelectorAll("metre-turn-item"))
          .filter(
            (row) =>
              row.shadowRoot?.querySelector(".message-body--user")?.textContent === expected.text,
          )
          .map((row) => ({
            optimistic: row.item?.envelope?.payload?.optimistic === true,
            commandId: row.item?.envelope?.commandId,
          }));
        const actual = {
          pending: view.filter((row) => row.optimistic).map((row) => row.commandId),
          committed: view.filter((row) => !row.optimistic).map((row) => row.commandId),
        };
        return (
          JSON.stringify(actual.pending) === JSON.stringify(expected.pending) &&
          JSON.stringify(actual.committed) === JSON.stringify(expected.committed) &&
          actual
        );
      }, wanted);
      return state.jsonValue();
    }
    await active.page.evaluate(
      ({ thread, text }) => {
        // This is the real local echo hook, not composer submission and not a send/RPC.
        document.querySelector("metre-app").recordOptimisticUserMessage(thread, text, "active-id");
      },
      { thread: THREAD, text: TEXT },
    );
    await requireRows(active, ["active-id"], []);
    await requireRows(passive, [], []);

    for (const { page } of pages) {
      await page.evaluate(() => window.echoFixture.accept(1, "other-id"));
    }
    const interim = [];
    for (const info of pages) {
      const pending = phase === "candidate" && info === active ? ["active-id"] : [];
      interim.push(await requireRows(info, pending, ["other-id"]));
      assert.equal(await info.page.locator("metre-app .live-error-banner").count(), 0);
      await info.page.screenshot({
        path: path.join(out, "echo-" + phase + "-" + info.role + "-interim.png"),
      });
    }

    const final = [];
    for (const info of pages) {
      await info.page.evaluate(() => window.echoFixture.accept(2, "active-id"));
      final.push(await requireRows(info, [], ["other-id", "active-id"]));
      assert.equal(await info.page.locator("metre-app .live-error-banner").count(), 0);
      await info.page.screenshot({
        path: path.join(out, "echo-" + phase + "-" + info.role + "-settled.png"),
      });
      assert.deepEqual(info.outside, []);
      assert.deepEqual(info.runtimeErrors, []);
      assert.deepEqual(await info.page.evaluate(() => window.echoFixture.status().blocked), []);
    }
    assert.deepEqual(final[0], final[1]);
    fs.writeFileSync(
      path.join(out, "echo-" + phase + "-fixture.json"),
      JSON.stringify(
        { head, phase, interim, final, transport: "in-page fixture; zero network or sends" },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
