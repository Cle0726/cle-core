// #792 hosted-only visual proof. Forked from the read-only mock verified by
// provider screenshot run 48891730249; no real provider, send or permission write.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STOCK = "167c24a930ff301a14a9f35df3eb8fd4a1998b21";
const PATCHED = "a380e9a54f34ff4e1134567e2fd490ba72808d77";
const SELECTED = "agent:metre:provider-reconnect-fixture";
const FILE = "tools/pr-shots/k6-metre-engine-composer-anchor.mjs";
const APP = "apps/metre-web/src/components/engine-menu/metre-engine-menu.ts";
const TEST = "apps/metre-web/src/components/engine-menu/metre-engine-menu.test.ts";
const HELPER_TRACE = {
  providerEvidenceRun: 48891730249,
  providerEvidenceArtifact: 16579286294,
  originHelperCommit: "7b64db78e29fb571f02fdd6c292ca1c1c1965f60",
  originHelperBlob: "bb8fac345f177153bc292824d863c049dfe4c3c0",
};
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const checkSource = (head, file, wanted) =>
  assert.equal(
    hash(execFileSync("git", ["show", head + ":" + file], { cwd: repoRoot })),
    wanted,
    file,
  );

export function checkAppAndHelper() {
  assert.equal(process.env.GITHUB_ACTIONS, "true", "hosted GitHub Actions only");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "self-hosted is not the gate");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  const dispatch = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const chosen = dispatch.inputs?.sha;
  const helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[a-f0-9]{40}$/);
  const head = git("rev-parse", "HEAD");
  assert.equal(head, chosen, "must build the selected app SHA");
  assert.ok(head === PATCHED || head === STOCK, "only exact stock and candidate commits");
  assert.equal(git("hash-object", "--no-filters", FILE), git("rev-parse", helper + ":" + FILE));
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
    "",
    "no post-checkout app or lockfile edits",
  );
  if (head === PATCHED) {
    assert.equal(git("rev-parse", "HEAD^"), STOCK);
    assert.deepEqual(
      git("diff", "--name-only", STOCK, PATCHED).split("\n").toSorted(),
      [APP, TEST].toSorted(),
    );
    checkSource(head, APP, "272e9a5b2cf8ca2bdf09d58b974d623aa9953cc1491ff48077fd7aa883dc2b22");
    checkSource(head, TEST, "30b18a0de7883de39357ad6bf3c4e8d4efd39fde6f1249229ea8a3e51d2538c1");
  } else {
    checkSource(head, APP, "7bf11184ae366c6b73764d0213e50cab355b30c2ed0cf01033a220ad11a22b2a");
  }
  return { head, helper, phase: head === PATCHED ? "candidate" : "baseline" };
}

/** Browser-local synthetic data only; no real WebSocket, provider, login, or permissions changes. */
export function installEngineAnchorSocket({ origin, selectedKey, theme }) {
  const time = Date.UTC(2026, 0, 5);
  Date.now = () => time;
  window.localStorage.setItem("pk.metre.theme.mode", theme);
  const state = {
    handshakes: 0,
    catalogReads: 0,
    approvalReads: 0,
    lastReleased: null,
    remote: "not_logged_in",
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
        state.lastReleased = state.remote;
        this.respond(id, catalog(state.remote));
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
  window.engineAnchorFixture = {
    status() {
      return {
        handshakes: state.handshakes,
        catalogReads: state.catalogReads,
        approvalReads: state.approvalReads,
        lastReleased: state.lastReleased,
        blocked: [...state.blocked],
      };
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

async function oneContext(browser, origin, out, identity, theme, dimensions, long) {
  const { width, height } = dimensions;
  const captures = [];
  const context = await browser.newContext({
    viewport: dimensions,
    locale: "zh-CN",
    serviceWorkers: "block",
    colorScheme: theme === "night" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    const outside = [],
      errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", async (route) => {
      if (new URL(route.request().url()).origin !== origin) {
        outside.push("blocked non-fixture HTTP resource");
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.addInitScript(installEngineAnchorSocket, { origin, selectedKey: SELECTED, theme });
    await page.goto(origin + "/metre/?session=" + encodeURIComponent(SELECTED), {
      waitUntil: "domcontentloaded",
    });
    await page.waitForFunction(() => {
      const status = window.engineAnchorFixture.status();
      return (
        status.handshakes === 1 &&
        status.catalogReads === 1 &&
        status.approvalReads > 0 &&
        status.lastReleased === "not_logged_in" &&
        document.querySelector("metre-app")?.model?.connection === "connected"
      );
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const host = page.locator("metre-app metre-composer-bar metre-engine-menu");
    await host.waitFor({ state: "visible" });
    assert.equal(await host.count(), 1);
    assert.ok(await host.evaluate((el) => el.assignedSlot?.name === "leading"));
    const counts = { engine: 0, model: 0 };
    await page.exposeFunction("observeEngineAnchorSelection", (which) => {
      counts[which] += 1;
    });
    await host.evaluate((el) => {
      el.addEventListener("engine-select", () => window.observeEngineAnchorSelection("engine"));
      el.addEventListener("engine-model-select", () =>
        window.observeEngineAnchorSelection("model"),
      );
    });
    if (long) {
      // Only seed innocuous catalog data through the real Lit model API. No CSS,
      // DOM insertion/repositioning, viewport alteration, or permission change.
      await page.locator("metre-app").evaluate(async (app) => {
        const old = app.model.engineMenuState;
        const chosen = old.engines.find((engine) => engine.id === old.selectedEngineId);
        if (chosen?.kind !== "built-in" || old.selectedModelId !== null) {
          throw new Error("expected a fresh built-in model with no selection");
        }
        const models = Array.from({ length: 48 }, (_, i) => ({
          id: "fixture-model-" + (i + 1),
          label: "测试模型 " + (i + 1),
        }));
        const engines = old.engines.slice();
        engines[engines.indexOf(chosen)] = { ...chosen, models };
        app.model = { ...app.model, engineMenuState: { ...old, engines } };
        await app.updateComplete;
      });
    }
    const banner = page.locator("metre-app .live-error-banner");
    assert.equal(await banner.count(), 0, "a runtime error banner contaminates the pair");
    const trigger = host.getByTestId("engine-chip");
    const popup = host.getByRole("menu", { includeHidden: true });
    const external = host.getByRole("menuitemradio", { name: "外部引擎 1" });
    const capture = async (label) => {
      const file = [
        identity.phase,
        width + "x" + height,
        theme,
        long ? "long" : "stock",
        label,
      ].join("-");
      const name = "engine-anchor-" + file + ".png";
      const image = await page.screenshot({ path: path.join(out, name), fullPage: false });
      captures.push({ name, sha256: hash(image) });
    };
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
    await trigger.click();
    await popup.waitFor({ state: "attached" });
    assert.equal(await external.isDisabled(), true);
    assert.equal(await external.getAttribute("aria-disabled"), "true");
    assert.match(await external.getAttribute("title"), /先登录/);
    const before = await readGeometry(popup);
    await capture("open");

    assert.deepEqual(before.screen, [width, height], "not the named viewport");
    assert.equal(before.scrollTop, 0);
    assert.equal(before.modelCount, long ? 48 : 0);
    assert.equal(before.selectedFixtureModel, false);
    let scrolled = null;
    if (identity.phase === "baseline") {
      assert.ok(before.rect.top >= before.trigger.bottom + 3, "stock popup no longer opens below");
      if (width === 820 && height === 1180) {
        assert.ok(
          before.rect.bottom > before.viewport.bottom + 1,
          "original screen-edge clipping did not reproduce",
        );
      }
      assert.equal(before.overflowY, "visible");
      assert.equal(before.scrollRoom, 0);
    } else {
      assert.ok(
        before.rect.bottom <= before.trigger.top - 3,
        "candidate must open above its real anchor",
      );
      assert.ok(
        inside(before.rect, before.clip),
        "candidate is clipped by viewport or a containing element",
      );
      assert.equal(before.overflowY, "auto");
      assert.ok(before.rect.bottom - before.rect.top <= 321);
      if (long) {
        assert.ok(
          before.scrollRoom >= 100 && !before.tailHit,
          "no real off-screen tail to exercise",
        );
        const { left, right, top, bottom } = before.rect;
        await page.mouse.move((left + right) / 2, (top + bottom) / 2);
        await page.mouse.wheel(0, before.scrollRoom + 64);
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
                  reject(new Error("wheel did not reach the same popup's last row"));
                }
              };
              check();
            }),
        );
        scrolled = await readGeometry(popup);
        assert.ok(scrolled.scrollTop >= before.scrollRoom - 1);
        assert.ok(scrolled.tailHit && inside(scrolled.tailRect, scrolled.clip));
        assert.equal(scrolled.selectedFixtureModel, false);
        for (const edge of ["top", "bottom", "left", "right"]) {
          assert.ok(Math.abs(scrolled.rect[edge] - before.rect[edge]) <= 1, "wheel moved the menu");
        }
        await capture("tail");
        const tail = popup.locator(".model-row").last();
        await tail.focus();
        assert.ok(await tail.evaluate((row) => row.matches(":focus")));
      } else {
        assert.equal(before.scrollRoom, 0);
      }
    }
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "detached" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.ok(await trigger.evaluate((button) => button.matches(":focus")));
    assert.deepEqual(counts, { engine: 0, model: 0 });
    assert.equal(await banner.count(), 0);
    const status = await page.evaluate(() => window.engineAnchorFixture.status());
    assert.deepEqual(status.blocked, []);
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    return {
      width,
      height,
      theme,
      long,
      before,
      scrolled,
      captures,
      mockStatus: status,
      selectionCounts: counts,
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const identity = checkAppAndHelper();
  const requestOut = process.argv.indexOf("--out");
  assert.ok(requestOut >= 0 && process.argv[requestOut + 1], "provide workflow --out directory");
  const out = path.resolve(process.argv[requestOut + 1]);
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
    const cases = [];
    for (const [theme, width, height] of [
      ["day", 820, 1180],
      ["night", 820, 1180],
      ["day", 390, 900],
    ]) {
      for (const long of [false, true]) {
        cases.push(
          await oneContext(browser, origin, out, identity, theme, { width, height }, long),
        );
      }
    }
    const receipt = { ...identity, ...HELPER_TRACE, browser: browser.version(), cases };
    fs.writeFileSync(
      path.join(out, "engine-anchor-" + identity.phase + ".json"),
      JSON.stringify(receipt, null, 2),
    );
    console.log(JSON.stringify(receipt));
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
