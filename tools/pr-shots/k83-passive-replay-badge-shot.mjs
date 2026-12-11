import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STOCK = "10d36cb3a27d2ab5dd0e82d03b24ad0d48217edd";
const CANDIDATE = "2648e5cfbe2240d3f338b7b8b801f9185976fa13";
const ORIGIN = "https://metre-passive-replay-fixture.invalid";
const THREAD = "agent:metre:fixture-passive-same-window";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function installPassiveReplaySocket({ origin, thread, windows }) {
  const at = Date.UTC(2026, 0, 5);
  Date.now = () => at;
  const state = {
    socket: null,
    blocked: [],
    hello: 0,
    histories: 0,
    replays: [],
    approvalReads: 0,
    fresh: false,
  };
  const reads = {
    "sessions.list": (p) => ({
      sessions: p.archived ? [] : [{ key: thread, label: "合成会话", updatedAt: at }],
    }),
    "chat.history": () => {
      state.histories += 1;
      return { sessionKey: thread, messages: [] };
    },
    "thread.events.replay": (p) => {
      if (p.threadId !== thread) {
        throw new Error("Unexpected synthetic replay scope");
      }
      const after = p.afterSequence ?? null;
      const read = state.fresh
        ? after === windows.initialEnd
          ? windows.replacement
          : after === windows.replacementEnd
            ? windows.emptyAfter
            : null
        : after === null
          ? windows.initial
          : after === windows.initialEnd
            ? windows.emptyInitial
            : null;
      if (!read) {
        state.blocked.push("unexpected fixture cursor");
        throw new Error("Unexpected synthetic replay cursor: " + String(after));
      }
      state.replays.push({ after, mode: read.mode, count: read.events.length });
      return read;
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
            payload: { nonce: "passive-replay-fixture" },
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
  window.passiveReplayFixture = {
    status() {
      return {
        blocked: [...state.blocked],
        hello: state.hello,
        histories: state.histories,
        replays: [...state.replays],
        approvalReads: state.approvalReads,
      };
    },
    dropPassive() {
      if (state.fresh || !state.socket || state.socket.readyState !== 1) {
        throw new Error("Cannot disconnect current passive fixture");
      }
      state.fresh = true;
      state.socket.close();
    },
    continueActive() {
      if (state.fresh || !state.socket || state.socket.readyState !== 1) {
        throw new Error("Cannot stream into current active fixture");
      }
      state.fresh = true;
      for (const row of windows.live) {
        state.socket.push({ type: "event", event: "thread.event", payload: row });
      }
    },
    deliverDuplicate() {
      if (!state.fresh || !state.socket || state.socket.readyState !== 1) {
        throw new Error("Cannot duplicate current fixture frame");
      }
      state.socket.push({ type: "event", event: "thread.event", payload: windows.live.at(-1) });
    },
  };
}

/** Materialize the exact stock store's own real 128-entry retention output. */
export function buildReplayWindows(createThreadEventStore, maxItems) {
  assert.equal(maxItems, 128);
  const store = createThreadEventStore();
  const append = (i) =>
    store.append(THREAD, "user_message", { role: "user", text: "固定合成记录 " + i }, { at: i });
  const reply = (cursor) => ({
    ...store.replayAfter(THREAD, cursor),
    threadId: THREAD,
    lastSequence: store.stats(THREAD).lastSequence,
  });
  for (let i = 1; i <= maxItems; i += 1) {
    append(i);
  }
  const initial = reply(undefined);
  const initialEnd = initial.lastSequence;
  const emptyInitial = reply(initialEnd);
  const live = [];
  for (let i = maxItems + 1; i <= maxItems * 2 + 1; i += 1) {
    live.push(append(i));
  }
  const replacement = reply(initialEnd);
  const replacementEnd = replacement.lastSequence;
  const emptyAfter = reply(replacementEnd);
  assert.equal(store.stats(THREAD).prunedUpTo, 129);
  assert.deepEqual([initial.events[0].sequence, initialEnd, initial.events.length], [1, 128, 128]);
  assert.deepEqual(
    [replacement.events[0].sequence, replacementEnd, replacement.events.length],
    [130, 257, 128],
  );
  assert.equal(replacement.mode, "snapshot");
  assert.equal(emptyAfter.mode, "delta");
  assert.equal(emptyAfter.events.length, 0);
  return { initial, initialEnd, emptyInitial, replacement, replacementEnd, emptyAfter, live };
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
  assert.ok(phase, "Exact base or candidate commit required");
  const backendPath = "src/gateway/thread-events.ts";
  const backendBlob = execFileSync("git", ["rev-parse", "HEAD:" + backendPath], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  assert.equal(backendBlob, "4978cadbe38738536b3b8bbb8a5af9553eeed5ec");
  const { createThreadEventStore, DEFAULT_MAX_ITEMS } = await import(
    pathToFileURL(path.join(repoRoot, backendPath)).href
  );
  const windows = buildReplayWindows(createThreadEventStore, DEFAULT_MAX_ITEMS);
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
        // The shipped live dock bounds the inner thread viewport. Overlay is a
        // different scroll lane and does not activate that size contract.
        viewport: { width: 1440, height: 900 },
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
        await route.fulfill({
          contentType: mime[path.extname(asset)] ?? "application/octet-stream",
          body: fs.readFileSync(asset),
        });
      });
      await page.addInitScript(installPassiveReplaySocket, {
        origin: ORIGIN,
        thread: THREAD,
        windows,
      });
      await page.goto(ORIGIN + "/metre/?session=" + encodeURIComponent(THREAD));
      await page.waitForFunction((key) => {
        const app = document.querySelector("metre-app");
        const stats = window.passiveReplayFixture.status();
        return (
          app?.model?.connection === "connected" &&
          app?.model?.selectedKey === key &&
          stats.hello === 1 &&
          stats.histories > 0 &&
          stats.approvalReads > 0 &&
          stats.replays.some((entry) => entry.after === null && entry.count === 128)
        );
      }, THREAD);
      pages.push({ role, page, outside, runtimeErrors });
    }
    const [active, passive] = pages;
    const timeline = passive.page.locator("metre-timeline");
    const scroll = timeline.locator(".scroll");
    const bottomButton = timeline.locator(".back-to-bottom");
    const badge = timeline.locator(".unread-badge");
    async function displayRows(info, first, last, size) {
      const handle = await info.page.waitForFunction(
        (expected) => {
          const timelineHost = document
            .querySelector("metre-app")
            ?.shadowRoot?.querySelector("metre-timeline");
          if (!timelineHost?.shadowRoot) {
            return false;
          }
          const rows = Array.from(timelineHost.shadowRoot.querySelectorAll("metre-turn-item"));
          if (
            rows.length !== expected.size ||
            rows[0]?.item?.sequence !== expected.first ||
            rows.at(-1)?.item?.sequence !== expected.last
          ) {
            return false;
          }
          const visibleLabels = rows.every(
            (row) =>
              row.shadowRoot?.querySelector(".message-body--user")?.textContent ===
              "固定合成记录 " + row.item.sequence,
          );
          return visibleLabels && rows.map((row) => row.item.sequence);
        },
        { first, last, size },
        { timeout: 12000 },
      );
      const sequences = await handle.jsonValue();
      assert.equal(new Set(sequences).size, sequences.length);
      return sequences;
    }
    async function assertQuiet(info) {
      assert.equal(await info.page.locator("metre-app .live-error-banner").count(), 0);
      assert.deepEqual(info.outside, []);
      assert.deepEqual(info.runtimeErrors, []);
      const status = await info.page.evaluate(() => window.passiveReplayFixture.status());
      assert.deepEqual(status.blocked, []);
      return status;
    }
    async function shot(label) {
      await assertQuiet(passive);
      await passive.page.screenshot({
        path: path.join(out, "passive-replay-" + phase + "-" + label + ".png"),
        animations: "disabled",
      });
    }
    const readScroll = () =>
      scroll.evaluate((el) => ({
        top: el.scrollTop,
        distance: el.scrollHeight - el.clientHeight - el.scrollTop,
      }));
    await displayRows(active, 1, 128, 128);
    await displayRows(passive, 1, 128, 128);
    // Do not inject a size or synthesize a scroll event: fail closed if the
    // real desktop shell doesn't give the timeline its own scroll viewport.
    const dock = await passive.page.evaluate(() => {
      const app = document.querySelector("metre-app");
      const layout = app?.shadowRoot?.querySelector("metre-live-layout");
      return {
        mode: layout?.splitMode ?? null,
        bounded: app?.hasAttribute("data-live-dock-viewport") ?? false,
        viewport: [innerWidth, innerHeight],
      };
    });
    const geometry = await scroll.evaluate((el) => ({
      client: el.clientHeight,
      height: el.scrollHeight,
      initialTop: el.scrollTop,
      overflow: getComputedStyle(el).overflowY,
    }));
    console.log("PASSIVE_REPLAY_SCROLL_SETUP " + JSON.stringify({ head, phase, dock, geometry }));
    assert.deepEqual(dock, { mode: "dock", bounded: true, viewport: [1440, 900] });
    assert.ok(geometry.client > 0 && geometry.height - geometry.client > 348);
    assert.ok(geometry.overflow === "auto" || geometry.overflow === "scroll");
    const rect = await scroll.boundingBox();
    assert.ok(
      rect && rect.width > 100 && rect.height > 100,
      "timeline has no visible scroll region",
    );
    assert.ok(
      rect.x >= 0 &&
        rect.y >= 0 &&
        rect.x + rect.width <= dock.viewport[0] + 1 &&
        rect.y + rect.height <= dock.viewport[1] + 1 &&
        geometry.client <= rect.height + 1,
      "timeline viewport should be contained in the real dock",
    );
    assert.ok(await scroll.isVisible());
    const startupScroll = await readScroll();
    console.log(
      "PASSIVE_REPLAY_STARTUP_OBSERVATION " +
        JSON.stringify({
          head,
          phase,
          scroll: startupScroll,
          assessment: "unassessed startup position; not part of the replay verdict",
        }),
    );

    await passive.page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    let wheelBefore = startupScroll;
    const downWheels = [];
    for (let attempt = 0; attempt < 3 && wheelBefore.distance > 1; attempt += 1) {
      const before = wheelBefore;
      const delta = Math.min(4096, Math.max(120, Math.ceil(before.distance) + 32));
      await passive.page.mouse.wheel(0, delta);
      // Allow compositor scroll and scroll listeners to settle; neither
      // element scrollTop nor the layout is assigned by the fixture.
      await passive.page.evaluate(
        () =>
          new Promise((resolve) => {
            const fallback = setTimeout(resolve, 220);
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                clearTimeout(fallback);
                resolve();
              }),
            );
          }),
      );
      wheelBefore = await readScroll();
      downWheels.push({ delta, before, after: wheelBefore });
    }
    console.log(
      "PASSIVE_REPLAY_WHEEL_PRECONDITION " +
        JSON.stringify({ head, phase, downWheels, wheelBefore }),
    );
    assert.ok(
      wheelBefore.top > 300 && wheelBefore.distance <= 1,
      "real user wheels did not establish physical bottom within three attempts",
    );
    await passive.page.mouse.wheel(0, -300);
    try {
      await passive.page.waitForFunction(
        (startingTop) => {
          const host = document
            .querySelector("metre-app")
            ?.shadowRoot?.querySelector("metre-timeline");
          const el = host?.shadowRoot?.querySelector(".scroll");
          return (
            Boolean(el) &&
            el.scrollTop > 0 &&
            startingTop - el.scrollTop > 48 &&
            el.scrollHeight - el.clientHeight - el.scrollTop > 48
          );
        },
        wheelBefore.top,
        { timeout: 8000 },
      );
      await bottomButton.waitFor({ state: "visible", timeout: 8000 });
    } catch (error) {
      console.log("PASSIVE_REPLAY_SCROLL_NOT_READY " + JSON.stringify(await readScroll()));
      throw error;
    }
    const baseScroll = await readScroll();
    assert.ok(wheelBefore.top - baseScroll.top > 48 && baseScroll.distance > 48);
    assert.equal(await badge.count(), 0);
    await shot("01-scrolled-before");

    await passive.page.evaluate(() => window.passiveReplayFixture.dropPassive());
    await active.page.evaluate(() => window.passiveReplayFixture.continueActive());
    const passiveAfter = await displayRows(passive, 130, 257, 128);
    const activeAfter = await displayRows(active, 2, 257, 256);
    assert.deepEqual(passiveAfter, activeAfter.slice(-128));
    assert.equal(
      (await passive.page.evaluate(() => window.passiveReplayFixture.status())).hello,
      2,
    );
    assert.ok(
      (await passive.page.evaluate(() => window.passiveReplayFixture.status())).replays.some(
        (r) => r.after === 128 && r.mode === "snapshot" && r.count === 128,
      ),
      "reconnect must really use the evicted cursor",
    );
    const anchored = await readScroll();
    assert.ok(Math.abs(anchored.top - baseScroll.top) <= 1, "passive viewport jumped");
    assert.ok(anchored.distance > 48);
    if (phase === "candidate") {
      assert.equal(await badge.isVisible(), true);
      assert.equal((await badge.textContent()).trim(), "128");
    } else {
      assert.equal(await badge.count(), 0);
    }
    await shot("02-after-reconnect");

    await passive.page.evaluate(async (key) => {
      window.passiveReplayFixture.deliverDuplicate();
      await document.querySelector("metre-app").syncThread(key);
    }, THREAD);
    await displayRows(passive, 130, 257, 128);
    assert.ok(
      (await passive.page.evaluate(() => window.passiveReplayFixture.status())).replays.some(
        (r) => r.after === 257 && r.mode === "delta" && r.count === 0,
      ),
    );
    assert.ok(Math.abs((await readScroll()).top - baseScroll.top) <= 1);
    if (phase === "candidate") {
      assert.equal(await badge.isVisible(), true);
      assert.equal((await badge.textContent()).trim(), "128");
    } else {
      assert.equal(await badge.count(), 0);
    }
    await bottomButton.click();
    await bottomButton.waitFor({ state: "hidden" });
    const cleared = await readScroll();
    assert.ok(cleared.distance <= 1, "user click did not reach the real bottom");
    assert.equal(await badge.count(), 0);
    await shot("03-back-to-bottom");
    const passiveStatus = await assertQuiet(passive);
    const activeStatus = await assertQuiet(active);
    assert.equal(activeStatus.hello, 1);
    console.log(
      "PASSIVE_REPLAY_RECEIPT " +
        JSON.stringify({
          head,
          phase,
          backendBlob,
          phases: {
            before: [1, 128],
            after: [130, 257],
            activeRetained: [2, 257],
            unread: phase === "candidate" ? 128 : 0,
          },
          pixelScroll: {
            initialTop: startupScroll.top,
            initialBottomGap: startupScroll.distance,
            realDownWheels: downWheels.length,
            wheelStart: wheelBefore.top,
            maxScroll: geometry.height - geometry.client,
            viewportClipped: true,
            base: baseScroll.top,
            after: anchored.top,
            bottomDistance: cleared.distance,
          },
          passiveReplays: passiveStatus.replays,
          retainedSuffixMatched: true,
          noOutsideNetworkOrActions: true,
          limits:
            "real hosted browser and exact in-process retention; not a real gateway or native windows",
        }),
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
