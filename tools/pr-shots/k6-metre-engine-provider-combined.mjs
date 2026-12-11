// Single hosted-only acceptance for the #792 anchor + #789 catalog-refresh interaction.
// The future pair MUST be explicitly frozen after #792 is merged. This file in its
// initial state intentionally cannot capture, build or start a browser.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PAIR = Object.freeze({
  before: "1254fc310e7ea0f9a25335b49cb4dd30bef9d76f", // exact actual main after #792, with #789 absent
  after: "1771bce20abdf42bca9457f3a46a769147084f99", // exact reviewed child of before with #789 and no other delta
});
const TRACE = Object.freeze({
  anchorHelper: "1fa140dd5c279975043d9539c9bfe45f59fbfba8",
  anchorHelperBlob: "81fb7bf2e35e08f28fd2952e4f84abef77093312",
  providerHelper: "7b64db78e29fb571f02fdd6c292ca1c1c1965f60",
  providerHelperBlob: "bb8fac345f177153bc292824d863c049dfe4c3c0",
});
const SELECTED = "agent:metre:provider-reconnect-fixture";
const FILE = "tools/pr-shots/k6-metre-engine-provider-combined.mjs";
const ENGINE = "apps/metre-web/src/components/engine-menu/metre-engine-menu.ts";
const PROVIDER = "apps/metre-web/src/controllers/live-shell-facade.ts";
const TEST = "apps/metre-web/src/controllers/live-shell-facade-provider-reconnect.test.ts";
const PROJECTION = "apps/metre-web/src/main.ts";
const WORKFLOW = ".github/workflows/pr-shots.yml";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const oid = (head, file) => git("rev-parse", head + ":" + file);

export function requireFrozenPair(pair = PAIR) {
  assert.match(pair.before ?? "", /^[a-f0-9]{40}$/, "before #792/#789 product pin not assigned");
  assert.match(pair.after ?? "", /^[a-f0-9]{40}$/, "after #792/#789 product pin not assigned");
  assert.notEqual(pair.before, pair.after, "before and after may not be the same product");
  return { before: pair.before, after: pair.after };
}

function checkHostedIdentity() {
  const pair = requireFrozenPair();
  assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted GitHub Actions only");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[a-f0-9]{40}$/);
  assert.equal(oid(helper, WORKFLOW), "b253e7f045362eb642041dd27b5e2374ef8cfe12");
  assert.equal(git("hash-object", "--no-filters", FILE), oid(helper, FILE));
  const head = git("rev-parse", "HEAD");
  assert.equal(head, dispatch.inputs?.sha, "target differs from supplied application SHA");
  const phase = head === pair.before ? "before" : head === pair.after ? "after" : null;
  assert.ok(phase, "head differs from the reviewed application pair");
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
    "",
    "runner restored only its helper, not changed product files",
  );
  assert.equal(oid(head, ENGINE), "4f3dc4a5feed2f4dbf4d6626df42a08e60c33a13");
  assert.equal(oid(head, PROJECTION), "107d5ba58a2be6ad4bced3442a50e505a38bafae");
  const facade = oid(head, PROVIDER);
  if (phase === "before") {
    assert.equal(facade, "49f511399c4e5f5bae06e98a7b39bca93b7c6bcb");
    assert.equal(git("ls-tree", head, "--", TEST), "", "before already contains the refresh test");
  } else {
    assert.equal(
      git("rev-parse", head + "^1"),
      pair.before,
      "the exact before commit must be the first parent",
    );
    assert.equal(facade, "8c9e587b514517e43a49033b6c9ed4a00054937c");
    assert.equal(oid(head, TEST), "41767be811076c21d8640712d7532c4e9ce25e76");
    assert.deepEqual(
      git("diff", "--name-only", pair.before, head).split("\n").toSorted(),
      [PROVIDER, TEST].toSorted(),
    );
    assert.equal(oid(pair.before, ENGINE), oid(head, ENGINE));
    assert.equal(oid(pair.before, PROJECTION), oid(head, PROJECTION));
  }
  return {
    head,
    helper,
    phase,
    pair,
    engine: oid(head, ENGINE),
    projection: oid(head, PROJECTION),
    facade,
  };
}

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

const inside = (a, b, tolerance = 1) =>
  a.left >= b.left - tolerance &&
  a.right <= b.right + tolerance &&
  a.top >= b.top - tolerance &&
  a.bottom <= b.bottom + tolerance;

async function readGeometry(popup) {
  return popup.evaluate((menu) => {
    const root = menu.getRootNode();
    const trigger = root.querySelector('[data-testid="engine-chip"]');
    const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const v = window.visualViewport;
    const viewport = {
      left: v?.offsetLeft ?? 0,
      top: v?.offsetTop ?? 0,
      right: (v?.offsetLeft ?? 0) + (v?.width ?? innerWidth),
      bottom: (v?.offsetTop ?? 0) + (v?.height ?? innerHeight),
    };
    const clip = { ...viewport };
    const clips = new Set(["hidden", "clip", "auto", "scroll"]);
    const composedParent = (e) => e.assignedSlot || e.parentElement || e.getRootNode().host || null;
    for (let p = composedParent(menu); p; p = composedParent(p)) {
      const style = getComputedStyle(p);
      const r = p.getBoundingClientRect();
      const left = r.left + p.clientLeft;
      const top = r.top + p.clientTop;
      if (clips.has(style.overflowX)) {
        clip.left = Math.max(clip.left, left);
        clip.right = Math.min(clip.right, left + p.clientWidth);
      }
      if (clips.has(style.overflowY)) {
        clip.top = Math.max(clip.top, top);
        clip.bottom = Math.min(clip.bottom, top + p.clientHeight);
      }
    }
    const rect = box(menu.getBoundingClientRect());
    const modelRows = [...menu.querySelectorAll(".model-row")];
    const tail = modelRows.at(-1);
    const tailRect = tail ? box(tail.getBoundingClientRect()) : null;
    const tailCenter = tailRect
      ? [(tailRect.left + tailRect.right) / 2, (tailRect.top + tailRect.bottom) / 2]
      : null;
    const tailHit = Boolean(tailCenter && tail.contains(root.elementFromPoint(...tailCenter)));
    return {
      viewport,
      clip,
      screen: [innerWidth, innerHeight],
      rect,
      trigger: box(trigger.getBoundingClientRect()),
      overflowY: getComputedStyle(menu).overflowY,
      scrollTop: menu.scrollTop,
      scrollRoom: menu.scrollHeight - menu.clientHeight,
      modelCount: modelRows.length,
      selectedFixtureModel: modelRows.some((node) => node.getAttribute("aria-checked") === "true"),
      tailRect,
      tailHit,
    };
  });
}

export function expectedCatalog(refreshed, stage) {
  const table = {
    ready: [1, 1, false, "ready", false],
    "held-denial": [2, refreshed ? 2 : 1, refreshed, "ready", false],
    "after-denial": [2, refreshed ? 2 : 1, false, refreshed ? "not_logged_in" : "ready", refreshed],
    "held-recovery": [
      3,
      refreshed ? 3 : 1,
      refreshed,
      refreshed ? "not_logged_in" : "ready",
      refreshed,
    ],
    recovered: [3, refreshed ? 3 : 1, false, "ready", false],
  };
  assert.ok(Object.hasOwn(table, stage), "unknown synthetic checkpoint");
  const [handshakes, catalogReads, waiting, lastReleased, disabled] = table[stage];
  return { handshakes, catalogReads, waiting, lastReleased, disabled };
}

function assertFits(geometry, width, height, optionCount) {
  assert.deepEqual(geometry.screen, [width, height]);
  assert.equal(geometry.modelCount, optionCount);
  assert.equal(geometry.selectedFixtureModel, false);
  assert.ok(
    geometry.rect.bottom <= geometry.trigger.top - 3,
    "candidate menu dropped below the real trigger",
  );
  assert.ok(
    inside(geometry.rect, geometry.clip),
    "engine menu clipped by viewport or composed ancestor",
  );
  assert.equal(geometry.overflowY, "auto");
  assert.ok(geometry.rect.bottom - geometry.rect.top <= 321, "engine popover exceeded cap");
}

async function oneContext(browser, origin, out, identity, theme, dimensions) {
  const { width, height } = dimensions;
  const name = ["engine-provider-combined", identity.phase, width + "x" + height, theme].join("-");
  const context = await browser.newContext({
    viewport: dimensions,
    locale: "zh-CN",
    serviceWorkers: "block",
    colorScheme: theme === "night" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    const outside = [];
    const errors = [];
    const snapshots = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      if (new URL(route.request().url()).origin !== origin) {
        outside.push("blocked non-fixture HTTP resource");
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.addInitScript(installProviderReconnectSocket, {
      origin,
      selectedKey: SELECTED,
      theme,
    });
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SELECTED), {
      waitUntil: "domcontentloaded",
    });
    const app = page.locator("metre-app");
    const status = () => page.evaluate(() => window.providerReconnectFixture.status());
    const isRefreshed = identity.phase === "after";
    const waitState = async (stage) => {
      const want = expectedCatalog(isRefreshed, stage);
      await page.waitForFunction(
        (expected) => {
          const s = window.providerReconnectFixture.status();
          return (
            s.handshakes === expected.handshakes &&
            s.catalogReads === expected.catalogReads &&
            s.waiting === expected.waiting &&
            s.lastReleased === expected.lastReleased &&
            s.approvalReads > 0 &&
            document.querySelector("metre-app")?.model?.connection === "connected"
          );
        },
        want,
        { timeout: 8000 },
      );
      return want;
    };
    await waitState("ready");
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const host = app.locator("metre-composer-bar metre-engine-menu");
    await host.waitFor({ state: "visible" });
    assert.equal(await host.count(), 1);
    assert.ok(await host.evaluate((element) => element.assignedSlot?.name === "leading"));
    const counts = { engine: 0, model: 0 };
    await page.exposeFunction("observeEngineProviderCombinedSelection", (which) => {
      counts[which] += 1;
    });
    await host.evaluate((el) => {
      el.addEventListener("engine-select", () =>
        window.observeEngineProviderCombinedSelection("engine"),
      );
      el.addEventListener("engine-model-select", () =>
        window.observeEngineProviderCombinedSelection("model"),
      );
    });
    const banner = app.locator(".live-error-banner");
    const trigger = host.getByTestId("engine-chip");
    const popup = host.getByRole("menu", { includeHidden: true });
    const external = host.getByRole("menuitemradio", { name: "外部引擎 1" });
    if (width === 390) {
      // On phones the real sidebar drawer can cover the composer. Close it with
      // the same topbar control a user has; leave the proven 820 path untouched.
      const layout = page.locator("metre-app metre-live-layout");
      const shell = layout.locator(".shell[data-split-mode]");
      assert.equal(await shell.getAttribute("data-split-mode"), "overlay");
      const sidebar = shell.locator(".stack-sidebar");
      assert.equal(await sidebar.count(), 1);
      const toggle = page.locator("metre-app").getByTestId("topbar-nav-toggle");
      if (await sidebar.isVisible()) {
        assert.equal(await toggle.getAttribute("aria-expanded"), "true");
        await toggle.click();
      }
      await shell.locator(".stack-sidebar[hidden]").waitFor({ state: "attached" });
      assert.equal(await sidebar.isVisible(), false);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      // Playwright's trial checks the real hit target without opening the menu.
      await trigger.click({ trial: true, timeout: 8000 });
    }

    const assertRow = async (disabled) => {
      assert.equal(await external.count(), 1);
      assert.equal(await external.isDisabled(), disabled);
      assert.equal(await external.getAttribute("aria-disabled"), String(disabled));
      if (disabled) {
        assert.match(await external.getAttribute("title"), /先登录/);
      }
      const state = await host.evaluate((menu) => {
        const menuModel = menu.menuState;
        const adapter = menuModel.engines.find((engine) => engine.kind === "external-adapter");
        const selected = menuModel.engines.find(
          (engine) => engine.id === menuModel.selectedEngineId,
        );
        return {
          externalAvailable: adapter?.available,
          selectedKind: selected?.kind,
          selectedModelId: menuModel.selectedModelId,
        };
      });
      assert.deepEqual(state, {
        externalAvailable: !disabled,
        selectedKind: "built-in",
        selectedModelId: null,
      });
      assert.equal(await banner.count(), 0, "runtime banner would invalidate the geometry");
    };
    const open = async () => {
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      await trigger.click();
      await popup.waitFor({ state: "attached" });
      assert.equal(await popup.count(), 1);
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await popup.waitFor({ state: "detached" });
      assert.equal(await trigger.getAttribute("aria-expanded"), "false");
      assert.ok(await trigger.evaluate((button) => button.matches(":focus")));
    };
    const snap = async (label, geometry) => {
      const png = name + "-" + label + ".png";
      const image = await page.screenshot({ path: path.join(out, png), fullPage: false });
      snapshots.push({ label, png, sha256: hash(image), geometry });
    };
    const short = async (stage, label) => {
      const want = await waitState(stage);
      await assertRow(want.disabled);
      const geometry = await readGeometry(popup);
      assertFits(geometry, width, height, 0);
      assert.equal(geometry.scrollRoom, 0);
      assert.equal(geometry.scrollTop, 0);
      if (label) {
        await snap(label, geometry);
      }
    };
    const reconnect = async (statusName) => {
      await page.evaluate((v) => window.providerReconnectFixture.disconnect(v), statusName);
      await page.waitForFunction(
        () => document.querySelector("metre-app")?.model?.connection === "reconnecting",
      );
      const send = app
        .locator("metre-composer-bar")
        .getByRole("button", { name: "发送", exact: true });
      assert.equal(await send.isDisabled(), true);
    };

    await open();
    await short("ready", "ready-open");
    await close();
    await open();
    await short("ready");
    await reconnect("not_logged_in");
    // The real open menu stays mounted across actual app transport repaint. A
    // held, undelivered reply must not darken the row prematurely.
    await short("held-denial", "held-open");
    if (isRefreshed) {
      await page.evaluate(() => window.providerReconnectFixture.releaseCatalog());
    }
    await short("after-denial");
    await close();
    await open();
    await short("after-denial", "denial-reopen");

    await reconnect("ready");
    await short("held-recovery");
    if (isRefreshed) {
      await page.evaluate(() => window.providerReconnectFixture.releaseCatalog());
    }
    await short("recovered");
    await close();
    await open();
    await short("recovered", "recovered-reopen");
    await close();

    // Only now add detached, synthetic built-in catalog rows by the existing
    // model setter; provider readiness/projection above was never overridden.
    await app.evaluate(async (appEl) => {
      const old = appEl.model.engineMenuState;
      const selected = old.engines.find((engine) => engine.id === old.selectedEngineId);
      if (selected?.kind !== "built-in" || old.selectedModelId !== null) {
        throw new Error("expected a fresh built-in catalog with no selection");
      }
      const models = Array.from({ length: 48 }, (_, i) => ({
        id: "fixture-" + (i + 1),
        label: "测试模型 " + (i + 1),
      }));
      const engines = old.engines.slice();
      engines[engines.indexOf(selected)] = { ...selected, models };
      appEl.model = { ...appEl.model, engineMenuState: { ...old, engines } };
      await appEl.updateComplete;
    });
    await open();
    await assertRow(false);
    const beforeWheel = await readGeometry(popup);
    assertFits(beforeWheel, width, height, 48);
    assert.equal(beforeWheel.scrollTop, 0);
    assert.ok(beforeWheel.scrollRoom >= 100 && !beforeWheel.tailHit);
    await snap("long-open", beforeWheel);
    const { left, right, top, bottom } = beforeWheel.rect;
    await page.mouse.move((left + right) / 2, (top + bottom) / 2);
    await page.mouse.wheel(0, beforeWheel.scrollRoom + 64);
    await popup.evaluate(
      (menu) =>
        new Promise((resolve, reject) => {
          const deadline = performance.now() + 2500;
          const check = () => {
            if (menu.scrollTop >= menu.scrollHeight - menu.clientHeight - 1) {
              resolve();
            } else if (performance.now() < deadline) {
              requestAnimationFrame(check);
            } else {
              reject(new Error("manual wheel did not reach last synthetic model"));
            }
          };
          check();
        }),
    );
    const afterWheel = await readGeometry(popup);
    assertFits(afterWheel, width, height, 48);
    assert.ok(afterWheel.scrollTop >= beforeWheel.scrollRoom - 1);
    assert.ok(afterWheel.tailHit && inside(afterWheel.tailRect, afterWheel.clip));
    for (const edge of ["top", "bottom", "left", "right"]) {
      assert.ok(
        Math.abs(afterWheel.rect[edge] - beforeWheel.rect[edge]) <= 1,
        "wheel moved the popup box",
      );
    }
    await snap("long-tail", afterWheel);
    const tail = popup.locator(".model-row").last();
    await tail.focus();
    assert.ok(await tail.evaluate((row) => row.matches(":focus")));
    await close();

    const finalStatus = await status();
    const expected = expectedCatalog(isRefreshed, "recovered");
    assert.equal(finalStatus.catalogReads, expected.catalogReads);
    assert.equal(finalStatus.handshakes, expected.handshakes);
    assert.equal(finalStatus.waiting, false);
    assert.ok(finalStatus.approvalReads > 0);
    assert.deepEqual(finalStatus.blocked, []);
    assert.deepEqual(counts, { engine: 0, model: 0 });
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    assert.equal(await banner.count(), 0);
    const receipt = {
      ...identity,
      ...TRACE,
      browser: browser.version(),
      width,
      height,
      theme,
      snapshots,
      finalStatus,
      selectionCounts: counts,
    };
    fs.writeFileSync(path.join(out, name + ".json"), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify(receipt));
    return receipt;
  } finally {
    await context.close();
  }
}

async function main() {
  const identity = checkHostedIdentity();
  const outIndex = process.argv.indexOf("--out");
  assert.ok(outIndex >= 0 && process.argv[outIndex + 1], "provide workflow --out directory");
  const out = path.resolve(process.argv[outIndex + 1]);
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
    const results = [];
    for (const [theme, width, height] of [
      ["day", 820, 1180],
      ["night", 820, 1180],
      ["day", 390, 900],
    ]) {
      console.log(JSON.stringify({ ...identity, case: { theme, width, height } }));
      results.push(await oneContext(browser, origin, out, identity, theme, { width, height }));
    }
    fs.writeFileSync(
      path.join(out, "engine-provider-combined-" + identity.phase + "-report.json"),
      JSON.stringify({ ...identity, ...TRACE, cases: results }, null, 2),
    );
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
