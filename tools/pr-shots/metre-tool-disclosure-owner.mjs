#!/usr/bin/env node
// Official hosted bare A/B only: mounted Metre timeline with synthetic, same-session
// tool records. Browser Tab/Enter owns focus/activation; JS only supplies fixture props.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-tool-disclosure-owner.mjs";
const workflow = ".github/workflows/pr-shots.yml";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baseline = "a2181afa91dc1e0d32905ce9ba72ab7b6c47dd4e";
const candidate = "74de832e695cc15e7fbb44086812ca5e22444a70";
const priorCandidate = "bd4b183b231e4e3ad4ab62588d7402a5901c2a59";
const baselineTree = "c974468d925954a712aab12fa87bbef9378c020a";
const candidateTree = "3801d4947cf56e2bb5961784255774f022d1e014";
const workflowBlob = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const lockBlob = "bf3b9ff2ceccbdd1b29a58b0d30b6439694b3ae9";
const turnFile = "apps/metre-web/src/components/thread/metre-turn-item.ts";
const testFile = "apps/metre-web/src/components/thread/metre-timeline-tool-disclosure.test.ts";
const baseTurnBlob = "fe1f36ce8ae6145db58a3d14e66cf9fc18726980";
const fixedTurnBlob = "280269572591837f78503429bbfcd60ca18141d2";
const fixedTestBlob = "d4de61bd620bc75690f396c2e37481188301aee5";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.equal(process.env.SHOTS_SCRIPT, script);
assert.match(process.env.GITHUB_RUN_ID ?? "", /^\d+$/);
assert.match(process.env.GITHUB_RUN_ATTEMPT ?? "", /^\d+$/);
const { inputs } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(inputs.script, script);
assert.equal(inputs.mode, "bare");
assert.equal(JSON.parse(inputs.runs_on), "ubuntu-latest");
const app = inputs.sha;
assert.ok(app === baseline || app === candidate);
const helper = process.env.GITHUB_SHA;
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const fixed = app === candidate;
const phase = fixed ? "candidate" : "baseline";
const tree = fixed ? candidateTree : baselineTree;
const turnBlob = fixed ? fixedTurnBlob : baseTurnBlob;

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const names = (left, right) =>
  git("diff", "--name-only", "--no-renames", left, right).split("\n").sort();
assert.equal(git("rev-parse", "HEAD"), app);
assert.equal(git("rev-parse", app + "^{tree}"), tree);
assert.equal(git("rev-list", "--parents", "-n", "1", candidate), candidate + " " + priorCandidate + " " + baseline);
assert.deepEqual(names(baseline, candidate), [testFile, turnFile]);
assert.equal(git("rev-parse", app + ":" + turnFile), turnBlob);
assert.equal(git("hash-object", "--no-filters", turnFile), turnBlob);
assert.equal(git("rev-parse", candidate + ":" + testFile), fixedTestBlob);
assert.equal(git("rev-parse", app + ":pnpm-lock.yaml"), lockBlob);
assert.equal(
  git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"),
  "",
);
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + baseline);
assert.deepEqual(names(baseline, helper), [script]);
assert.equal(git("rev-parse", helper + ":" + workflow), workflowBlob);
const helperTree = git("rev-parse", helper + "^{tree}");
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);

assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
const out = path.join(root, "shots");
fs.mkdirSync(out, { recursive: true });
assert.equal(fs.readdirSync(out).length, 0, "fresh shot directory required");
const childEnv = Object.fromEntries(
  ["PATH", "HOME", "RUNNER_TEMP", "TMPDIR", "LANG", "LC_ALL", "CI", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]),
);
execFileSync(
  process.execPath,
  [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  {
    cwd: path.join(root, "apps", "metre-web"),
    stdio: "inherit",
    env: childEnv,
  },
);

const dist = path.join(root, "dist", "metre-web");
const realDist = fs.realpathSync(dist);
const origin = "http://127.0.0.1:48298";
const contentTypes = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

const fixtureSession = "agent:fixture:k83-tool-disclosure";
const steps = {
  a: { id: "record-a", title: "合成工具 A", output: "A 的合成输出 · 第一版" },
  aUpdated: { id: "record-a", title: "合成工具 A", output: "A 的合成输出 · 刷新后" },
  b: { id: "record-b", title: "合成工具 B", output: "B 的合成输出 · 独立记录" },
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const records = [];
const postPngVisual = [];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const width of [390, 820]) {
    const height = 760;
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
      colorScheme: "light",
      locale: "zh-CN",
      reducedMotion: "reduce",
      serviceWorkers: "block",
      acceptDownloads: false,
      permissions: [],
    });
    try {
      const staticAssets = new Map();
      const denied = [],
        sockets = [],
        errors = [],
        downloads = [],
        workers = [];
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (
          request.method() === "GET" &&
          url.origin === origin &&
          url.pathname.startsWith("/metre/")
        ) {
          const file = path.resolve(
            dist,
            decodeURIComponent(url.pathname.slice(7)) || "index.html",
          );
          const type = contentTypes[path.extname(file)];
          if (
            file.startsWith(dist + path.sep) &&
            type &&
            fs.existsSync(file) &&
            fs.statSync(file).isFile() &&
            fs.realpathSync(file).startsWith(realDist + path.sep)
          ) {
            const bytes = fs.readFileSync(file);
            staticAssets.set(url.pathname, digest(bytes));
            await route.fulfill({
              body: bytes,
              contentType: type,
              headers: { "content-security-policy": csp, "referrer-policy": "no-referrer" },
            });
            return;
          }
        }
        if (
          request.method() === "GET" &&
          url.origin === origin &&
          url.pathname === "/favicon.ico"
        ) {
          await route.fulfill({ status: 204 });
          return;
        }
        denied.push([request.method(), url.origin, url.pathname]);
        await route.abort("blockedbyclient");
      });
      await context.routeWebSocket("**", async (socket) => {
        sockets.push("attempt");
        await socket.close({ code: 1008, reason: "fixture does not use a gateway" });
      });
      await context.addInitScript(() => {
        const attempts = [];
        Object.defineProperty(window, "toolDisclosureBlockedActions", { value: attempts });
        const deny = (name) => () => {
          attempts.push(name);
          throw new Error("fixture action denied: " + name);
        };
        // Preserve absence of the Clipboard API; instrument only existing public methods.
        const clipboard = navigator.clipboard;
        for (const name of ["read", "readText", "write", "writeText"]) {
          if (typeof clipboard?.[name] === "function") {
            Object.defineProperty(clipboard, name, {
              configurable: true,
              value: deny("clipboard." + name),
            });
          }
        }
        if (typeof document.execCommand === "function") {
          Object.defineProperty(document, "execCommand", {
            configurable: true,
            value: deny("document.execCommand"),
          });
        }
      });

      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(message.text());
        }
      });
      page.on("download", () => downloads.push("attempt"));
      page.on("worker", () => workers.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => window.Pinkie?.metreWeb?.ready);
      await page.evaluate(
        async ({ session, a }) => {
          const mounted = document.querySelector("metre-app");
          if (!mounted?.scenarioSnapshot) {
            throw new Error("missing isolated scenario bootstrap");
          }
          mounted.remove();
          const surface = document.createElement("main");
          surface.style.cssText =
            "width:100%;height:680px;overflow:hidden;background:var(--metre-bg)";
          const timeline = document.createElement("metre-timeline");
          if (!timeline.updateComplete) {
            throw new Error("missing compiled timeline component");
          }
          timeline.pinStorage = null;
          timeline.sessionKey = session;
          const identities = new WeakMap();
          let sequence = 0;
          const identify = (node) => {
            if (!identities.has(node)) {
              identities.set(node, ++sequence);
            }
            return identities.get(node);
          };
          const events = [];
          const set = async ({ id, title, output }) => {
            timeline.items = [
              {
                type: "event",
                id,
                sequence: 11,
                threadId: session,
                kind: "tool_call",
                envelope: {
                  id,
                  sequence: 11,
                  threadId: session,
                  kind: "tool_call",
                  payload: { toolName: title, status: "completed", stdout: output },
                },
              },
            ];
            await timeline.updateComplete;
          };
          const current = async () => {
            await timeline.updateComplete;
            const rows = [...timeline.shadowRoot.querySelectorAll("metre-turn-item")];
            if (
              !timeline.isConnected ||
              document.querySelector("metre-app") ||
              rows.length !== 1 ||
              timeline.sessionKey !== session ||
              timeline.items.length !== 1 ||
              rows[0].item !== timeline.items[0] ||
              rows[0].item.threadId !== session
            ) {
              throw new Error("selected row/same-session contract violated");
            }
            const row = rows[0];
            await row.updateComplete;
            const card = row.shadowRoot.querySelector("metre-tool-card");
            if (!card) {
              throw new Error("missing actual tool card");
            }
            await card.updateComplete;
            const header = card.shadowRoot.querySelector("button.header");
            if (!header) {
              throw new Error("missing actual disclosure button");
            }
            return { row, card, header };
          };
          const targetRecord = (event) => {
            const clicked = event.composedPath()[0];
            const card = clicked?.getRootNode?.().host;
            return { header: clicked?.matches?.("button.header") === true, id: card?.id ?? null };
          };
          // Passive evidence recording only. No listener moves focus, prevents default,
          // changes an observer, activates a control, or dispatches a synthetic event.
          document.addEventListener(
            "keydown",
            (event) => {
              events.push({
                type: "key",
                key: event.key,
                trusted: event.isTrusted,
                ...targetRecord(event),
              });
            },
            { capture: true, passive: true },
          );
          document.addEventListener(
            "click",
            (event) => {
              events.push({
                type: "click",
                detail: event.detail,
                trusted: event.isTrusted,
                ...targetRecord(event),
              });
            },
            { capture: true, passive: true },
          );

          surface.append(timeline);
          document.body.append(surface);
          await set(a);
          window.toolDisclosureFixture = {
            set,
            events,
            // Diagnostic only: read styles after the original PNG, never alter the fixture.
            measureVisualState: () => {
              const row = timeline.shadowRoot.querySelector("metre-turn-item");
              const host = row?.shadowRoot?.querySelector("metre-tool-card");
              const header = host?.shadowRoot?.querySelector("button.header");
              const keys = [
                "background-color", "color", "box-shadow", "border-top-color",
                "border-right-color", "border-left-color", "border-top-width",
                "border-right-width", "border-left-width", "border-top-style",
                "border-top-left-radius", "border-top-right-radius", "outline-color",
                "outline-style", "outline-width", "outline-offset", "transform",
                "transform-origin", "zoom", "opacity", "overflow-x", "overflow-y",
                "transition-property", "transition-duration", "animation-name",
              ];
              const describe = (node) => {
                if (!node) return null;
                const style = getComputedStyle(node);
                const { x, y, width, height } = node.getBoundingClientRect();
                return {
                  bounds: [x, y, width, height],
                  scroll: [node.scrollLeft, node.scrollTop, node.scrollWidth, node.scrollHeight],
                  effectiveZoom: node.currentCSSZoom ?? null,
                  states: [
                    ":focus", ":focus-within", ":focus-visible", ":hover", ":active",
                  ].filter((selector) => node.matches(selector)),
                  css: Object.fromEntries(keys.map((key) => [key, style.getPropertyValue(key)])),
                  animations: node.getAnimations().map((animation) => ({
                    name: animation.animationName ?? animation.transitionProperty ?? null,
                    state: animation.playState,
                    pending: animation.pending,
                    currentTime: typeof animation.currentTime === "number" ? animation.currentTime : null,
                    progress: animation.effect?.getComputedTiming().progress ?? null,
                  })),
                };
              };
              const viewport = window.visualViewport;
              return {
                at: performance.now(),
                dpr: window.devicePixelRatio,
                page: [innerWidth, innerHeight, scrollX, scrollY],
                viewport: viewport
                  ? [viewport.width, viewport.height, viewport.scale, viewport.offsetLeft, viewport.offsetTop]
                  : null,
                header: describe(header),
                card: describe(header?.closest(".card")),
                host: describe(host),
                row: describe(row),
              };
            },
            inspect: async () => {
              const { row, card, header } = await current();
              const body = card.shadowRoot.querySelector(".body");
              const output = body?.querySelector("pre");
              const region = header.getAttribute("aria-controls");
              const rect = header.getBoundingClientRect();
              const style = getComputedStyle(header);
              let active = document.activeElement;
              while (active?.shadowRoot?.activeElement) {
                active = active.shadowRoot.activeElement;
              }
              return {
                id: card.id,
                sessionKey: timeline.sessionKey,
                sequence: row.item.sequence,
                row: identify(row),
                card: identify(card),
                headerTag: header.tagName,
                title: header.querySelector(".title").textContent.trim(),
                expanded: header.getAttribute("aria-expanded"),
                body: body !== null,
                output: output?.textContent?.trim() ?? null,
                controlsCorrect: body
                  ? region === body.id && body.getAttribute("aria-labelledby") === header.id
                  : region === null,
                focused: active === header,
                visible:
                  rect.width > 0 &&
                  rect.height > 0 &&
                  rect.left >= 0 &&
                  rect.right <= innerWidth &&
                  rect.top >= 0 &&
                  rect.bottom <= innerHeight &&
                  style.visibility !== "hidden" &&
                  style.display !== "none" &&
                  style.opacity !== "0",
              };
            },
          };
        },
        { session: fixtureSession, a: steps.a },
      );

      await page.evaluate(() => document.fonts.ready.then(() => true));
      const snapshot = () => page.evaluate(() => window.toolDisclosureFixture.inspect());
      const set = (sample) =>
        page.evaluate((next) => window.toolDisclosureFixture.set(next), sample);
      const expected = (actual, sample, open) => {
        assert.equal(actual.id, sample.id);
        assert.equal(actual.title, sample.title);
        assert.equal(actual.sessionKey, fixtureSession);
        assert.equal(actual.sequence, 11);
        assert.equal(actual.headerTag, "BUTTON");
        assert.equal(actual.visible, true);
        assert.equal(actual.expanded, open ? "true" : "false");
        assert.equal(actual.body, open);
        assert.equal(actual.output, open ? sample.output : null);
        assert.equal(actual.controlsCorrect, true);
      };
      const focusByTab = async () => {
        if (!(await snapshot()).focused) {
          await page.keyboard.press("Tab");
          assert.equal((await snapshot()).focused, true, "real Tab must focus the disclosure");
        }
      };
      const screenshots = [];
      const capture = async (step) => {
        const name = width + "-" + phase + "-" + step + ".png";
        const bytes = await page.screenshot({
          path: path.join(out, name),
          animations: "disabled",
          caret: "hide",
        });
        assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
        assert.equal(bytes.subarray(12, 16).toString(), "IHDR");
        assert.equal(bytes.readUInt32BE(16), width);
        assert.equal(bytes.readUInt32BE(20), height);
        screenshots.push({ name, width, height, bytes: bytes.length, sha256: digest(bytes) });
        if (["a-same-id-refresh", "b-replaced-before-activation", "b-explicitly-opened"].includes(step)) {
          postPngVisual.push({
            name,
            state: await page.evaluate(() => window.toolDisclosureFixture.measureVisualState()),
          });
        }
      };
      const aClosed = await snapshot();
      assert.equal(aClosed.focused, false);
      expected(aClosed, steps.a, false);
      await capture("a-initial");

      await focusByTab();
      await page.keyboard.press("Enter");
      const aOpened = await snapshot();
      expected(aOpened, steps.a, true);
      assert.deepEqual(
        [aOpened.row, aOpened.card, aOpened.focused],
        [aClosed.row, aClosed.card, true],
      );
      await capture("a-explicitly-opened");

      await set(steps.aUpdated);
      const aRefreshed = await snapshot();
      expected(aRefreshed, steps.aUpdated, true);
      assert.deepEqual(
        [aRefreshed.row, aRefreshed.card, aRefreshed.focused],
        [aOpened.row, aOpened.card, true],
      );
      await capture("a-same-id-refresh");

      await set(steps.b);
      const bReplaced = await snapshot();
      expected(bReplaced, steps.b, !fixed);
      assert.equal(bReplaced.row, aRefreshed.row, "same timeline row, not navigation or remount");
      assert.equal(bReplaced.card === aRefreshed.card, !fixed);
      await capture("b-replaced-before-activation");

      await focusByTab();
      await page.keyboard.press("Enter");
      const bEntered = await snapshot();
      expected(bEntered, steps.b, fixed);
      assert.equal(bEntered.card, bReplaced.card);
      assert.equal(bEntered.focused, true);
      // Baseline's first B activation closes its incorrectly pre-opened body.
      // Bring both phases to the same final explicitly opened B for a control pair.
      if (!fixed) {
        await page.keyboard.press("Enter");
      }
      const bOpened = await snapshot();
      expected(bOpened, steps.b, true);
      assert.equal(bOpened.focused, true);
      await capture("b-explicitly-opened");

      const userEvidence = await page.evaluate(() => ({
        events: window.toolDisclosureFixture.events,
        blockedActions: window.toolDisclosureBlockedActions,
      }));
      const hits = userEvidence.events.filter(
        (event) => event.type === "click" || event.key === "Enter",
      );
      const activations = ["record-a", "record-b", ...(!fixed ? ["record-b"] : [])];
      assert.deepEqual(
        hits,
        activations.flatMap((id) => [
          { type: "key", key: "Enter", trusted: true, header: true, id },
          { type: "click", detail: 0, trusted: true, header: true, id },
        ]),
      );
      const tabs = userEvidence.events.filter((event) => event.key === "Tab");
      assert.equal(tabs.length, bReplaced.focused ? 1 : 2);
      assert.ok(tabs.every((event) => event.trusted));
      assert.deepEqual(
        [denied, sockets, errors, downloads, workers, userEvidence.blockedActions],
        [[], [], [], [], [], []],
      );
      assert.ok(staticAssets.has("/metre/"));
      assert.ok([...staticAssets.keys()].some((key) => key.endsWith(".js")));
      records.push({
        width,
        height,
        aClosed,
        aOpened,
        aRefreshed,
        bReplaced,
        bEntered,
        bOpened,
        keyboard: userEvidence.events,
        screenshots,
        staticAssets: Object.fromEntries(staticAssets),
        denied,
        sockets,
        errors,
        downloads,
        workers,
        blockedActions: userEvidence.blockedActions,
      });
    } finally {
      await context.close();
    }
  }
  assert.equal(records.flatMap(({ screenshots }) => screenshots).length, 10);
  const receipt = {
    schema: "metre-tool-disclosure-owner-v1",
    phase,
    app,
    tree,
    turnBlob,
    lockBlob,
    helper,
    helperTree,
    helperBlob,
    workflowBlob,
    mode: "bare",
    run: Number(process.env.GITHUB_RUN_ID),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    runner: process.env.RUNNER_ENVIRONMENT,
    os: process.env.RUNNER_OS,
    browser: browser.version(),
    fixture: "mounted standalone Metre timeline, synthetic tool props, no gateway",
    records,
  };
  console.log("METRE_TOOL_DISCLOSURE_OWNER_RECEIPT=" + JSON.stringify(receipt));
  for (const frame of postPngVisual) {
    console.log("METRE_TOOL_DISCLOSURE_OWNER_POST_PNG_VISUAL=" + JSON.stringify({
      app, phase, run: receipt.run, attempt: receipt.attempt, ...frame,
    }));
  }
} finally {
  await browser.close();
}
