#!/usr/bin/env node
// Hosted Metre K8-3 evidence for focus on a new blank session (synthetic host).
// Synthetic in-memory records only. Requests, sockets, downloads and mutations are denied.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-new-session-focus.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "748495dcb9676717a73c5e5b5cc7be7840281222";
const priorFix = "6f80fa91cf4aefe2705644f6a3022820f4ac0447";
const fix = "333a94912b6331ed89a662d55f48bc8a4ff03db2";
const helperRef = "refs/heads/lian/verify-metre-new-session-focus-748495dc";
const trees = {
  [base]: "f7b16e0d1970869d4371b9a2afabfd7b3ddcdf63",
  [fix]: "8ac8d28787af3a1c218babb61f23c96014f76a95",
};
const fields = {
  "apps/metre-web/src/a11y/workspace-shortcuts.test.ts": [
    "dddf2034e1ea1df0711569b9f1766c402628628f",
    "49eb067d2badbebb459538aba081dc7a02d830eb",
  ],
  "apps/metre-web/src/components/metre-app.ts": [
    "0cd3aa91e03bfe0c9c58aa2456231a8db9f7e8f4",
    "0250c2a549c5e8a9271d017f993803a85865b9cc",
  ],
};
const workflow = ".github/workflows/pr-shots.yml";
const workflowBlob = "b253e7f045362eb642041dd27b5e2374ef8cfe12";
const helper = process.env.GITHUB_SHA;
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.GITHUB_REPOSITORY, "Cle0726/cle-core");
assert.equal(process.env.RUNNER_OS, "Linux");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.SHOTS_MODE, "bare");
assert.equal(process.env.SHOTS_SCRIPT, script);
assert.equal(process.env.GITHUB_REF, helperRef);
assert.equal(process.env.GITHUB_WORKFLOW_SHA, helper);
assert.equal(process.env.GITHUB_WORKFLOW_REF, process.env.GITHUB_REPOSITORY + "/" + workflow + "@" + helperRef);
const positiveRunInteger = (value) => {
  assert.match(value ?? "", /^[1-9][0-9]*$/);
  const result = Number(value);
  assert.ok(Number.isSafeInteger(result));
  return result;
};
const runId = positiveRunInteger(process.env.GITHUB_RUN_ID);
const runAttempt = positiveRunInteger(process.env.GITHUB_RUN_ATTEMPT);
const { inputs } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
assert.equal(inputs.script, script);
assert.equal(inputs.mode, "bare");
assert.equal(JSON.parse(inputs.runs_on), "ubuntu-latest");
const sourceSha = inputs.sha;
assert.ok(sourceSha === base || sourceSha === fix);
assert.match(helper ?? "", /^[a-f0-9]{40}$/);
const phase = sourceSha === base ? "baseline" : "candidate";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const names = (left, right) => git("diff", "--name-only", "--no-renames", left, right).split("\n").toSorted();
assert.equal(git("rev-parse", "HEAD"), sourceSha);
const productHistory = [base, fix];
const parents = { [base]: ["5cf5516f869923efd9d3d60ade51914fda167091","5cf577404175fecea3d5bb17caa53d05745e5770"], [fix]: [priorFix, base] };
for (const commit of productHistory) {
  assert.equal(git("rev-list", "--parents", "-n", "1", commit), [commit, ...parents[commit]].join(" "));
}
const productPaths = Object.keys(fields).toSorted();
assert.deepEqual(names(base, fix), productPaths);
for (const [index, commit] of productHistory.entries()) {
  assert.equal(git("rev-parse", commit + "^{tree}"), trees[commit]);
  for (const [file, blobs] of Object.entries(fields)) {
    assert.equal(git("rev-parse", commit + ":" + file), blobs[index]);
  }
}
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web", "pnpm-lock.yaml"), "");
assert.equal(git("rev-list", "--parents", "-n", "1", helper), helper + " " + base);
assert.deepEqual(names(base, helper), [script]);
const helperBlob = git("rev-parse", helper + ":" + script);
assert.equal(git("hash-object", "--no-filters", script), helperBlob);
for (const commit of [base, fix, helper]) {
  assert.equal(git("rev-parse", commit + ":" + workflow), workflowBlob);
}
assert.deepEqual(git("diff", "--name-only", "--no-renames", "HEAD", "--", ".", ":(exclude)" + script), "");
assert.equal(git("hash-object", "--no-filters", workflow), workflowBlob);

assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
assert.equal(fs.realpathSync(process.cwd()), fs.realpathSync(root));
const out = path.join(root, "shots");
assert.ok(!fs.existsSync(out), "expected an unused shots directory");
fs.mkdirSync(out);
const dist = path.join(root, "dist", "metre-web");
const childEnv = Object.fromEntries(
  ["PATH", "HOME", "RUNNER_TEMP", "TMPDIR", "LANG", "LC_ALL", "CI", "PLAYWRIGHT_BROWSERS_PATH"]
    .filter((key) => process.env[key] !== undefined)
    .map((key) => [key, process.env[key]]),
);
execFileSync(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"],
  { cwd: path.join(root, "apps", "metre-web"), stdio: "inherit", env: childEnv });
const physical = fs.realpathSync(dist);
const origin = "http://127.0.0.1:48307";
const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const screenshotHeight = 760;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const records = [];
const cases = ["ctrl", "meta", "external-focus", "external-focus-removed", "detach-reattach"];
const browser = await chromium.launch({ headless: true, env: childEnv });
try {
  for (const [width, caseName] of [820, 1440].flatMap((w) => cases.map((name) => [w, name]))) {
    const ctx = await browser.newContext({
      viewport: { width, height: screenshotHeight }, deviceScaleFactor: 1, colorScheme: "light",
      locale: "zh-CN", reducedMotion: "reduce", serviceWorkers: "block",
      acceptDownloads: false, permissions: [],
    });
    try {
      const denied = [], sockets = [], errors = [], downloads = [], routes = [], popups = [];
      await ctx.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (["document", "script", "stylesheet", "font", "image"].includes(req.resourceType()) &&
            req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/")) {
          const file = path.resolve(dist, decodeURIComponent(url.pathname.slice(7)) || "index.html");
          const ext = path.extname(file);
          if (file.startsWith(dist + path.sep) && Object.hasOwn(mime, ext) && fs.existsSync(file) &&
              fs.statSync(file).isFile() && fs.realpathSync(file).startsWith(physical + path.sep)) {
            routes.push(url.pathname);
            await route.fulfill({
              path: file, contentType: mime[ext],
              headers: { "content-security-policy": csp, "referrer-policy": "no-referrer" },
            });
            return;
          }
        }
        if (req.method() === "GET" && url.origin === origin && url.pathname === "/favicon.ico") {
          await route.fulfill({ status: 204 }); return;
        }
        denied.push([req.method(), url.origin, url.pathname]);
        await route.abort("blockedbyclient");
      });
      await ctx.routeWebSocket("**", async (socket) => {
        sockets.push("attempt");
        await socket.close({ code: 1008, reason: "fixture forbids gateway" });
      });
      await ctx.addInitScript(() => {
        const attempts = [];
        Object.defineProperty(window, "newSessionFocusWriteAttempts", { value: attempts });
        const deny = (name) => () => {
          attempts.push(name);
          throw new Error("Synthetic fixture blocked " + name);
        };
        for (const method of ["setItem", "removeItem", "clear"]) {
          Object.defineProperty(Storage.prototype, method, { value: deny("storage." + method) });
        }
        const clipboard = Object.fromEntries(
          ["read", "readText", "write", "writeText"].map((key) => [key, deny("clipboard." + key)]),
        );
        Object.defineProperty(navigator, "clipboard", { value: Object.freeze(clipboard) });
      });
      const page = await ctx.newPage();
      ctx.on("page", () => popups.push("unexpected page"));
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") {
          errors.push(message.text());
        }
      });
      page.on("download", () => downloads.push("attempt"));
      await page.goto(origin + "/metre/?scenario=mw-split-board&theme=day");
      await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
      const setup = await page.evaluate(async (kind) => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) {
          throw new Error("expected isolated bootstrap");
        }
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const app = document.createElement("metre-app");
        const key = "agent:fixture:blank-session-focus";
        const label = "合成旧会话";
        const text = "合成旧消息：新会话里不应再出现。";
        const draft = "合成草稿（不会发送）";
        const sessions = Object.freeze([Object.freeze({ key, label })]);
        app.model = Object.freeze({ sessions, selectedKey: key, connection: "connected" });
        const envelope = Object.freeze({
          id: "old-fixture-reply", sequence: 1, threadId: key,
          kind: "assistant_message", payload: Object.freeze({ text }),
        });
        app.items = [Object.freeze({ ...envelope, type: "event", envelope })];
        app.setComposerDraft(draft);
        document.body.append(app);
        const outside = document.createElement("button");
        outside.type = "button";
        outside.textContent = "合成外部控件";
        const moved = kind === "external-focus" || kind === "external-focus-removed";
        if (moved) {
          outside.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:10";
          document.body.append(outside);
        }

        await app.updateComplete;
        const meta = app.shadowRoot.querySelector("metre-session-meta");
        const timeline = app.shadowRoot.querySelector("metre-timeline");
        const composer = app.shadowRoot.querySelector("metre-composer-bar");
        if (!meta || !timeline || !composer) {
          throw new Error("live thread did not mount");
        }
        timeline.pinStorage = null;
        await Promise.all([meta.updateComplete, timeline.updateComplete, composer.updateComplete]);
        const turn = timeline.shadowRoot.querySelector("metre-turn-item");
        if (!turn) {
          throw new Error("expected synthetic thread row");
        }
        await turn.updateComplete;
        const title = meta.shadowRoot.querySelector(".title-text");
        const textarea = composer.shadowRoot.querySelector("textarea.input");
        if (!title || !textarea) {
          throw new Error("expected real keyboard controls");
        }
        const active = () => {
          let element = document.activeElement;
          while (element?.shadowRoot?.activeElement) {
            element = element.shadowRoot.activeElement;
          }
          return element;
        };
        const focusRole = () => {
          switch (active()) {
            case title: return "title";
            case textarea: return "composer";
            case outside: return "outside";
            case document.body:
            case document.documentElement:
            case null: return "document";
            default: return "other";
          }
        };
        const state = { app, title, textarea, focusRole, intents: [], keys: [], actions: [], settled: false, reattached: 0, movedSeen: false, detachedSeen: false };
        window.newSessionFocusFixture = state;
        for (const name of [
          "metre-composer-submit", "metre-composer-input", "metre-send-message",
          "metre-session-jump", "metre-session-rename", "metre-abort-turn",
        ]) {
          app.addEventListener(name, (event) => state.actions.push(event.type));
        }
        window.addEventListener("keydown", (event) => {
          if (event.key === "Tab" || event.key.toLowerCase() === "n") {
            state.keys.push({
              key: event.key, trusted: event.isTrusted, ctrl: event.ctrlKey, meta: event.metaKey,
              prevented: event.defaultPrevented,
              fromTitle: event.composedPath()[0] === title,
            });
          }
        }, true);
        app.addEventListener("metre-new-session", () => {
          state.intents.push({ oldSelected: app.model.selectedKey === key, focus: focusRole() });
          if (moved) {
            outside.focus(); // Controlled host intervention, not an observed user gesture.
            state.movedSeen = focusRole() === "outside";
          }
          queueMicrotask(async () => {
            if (kind === "external-focus-removed") outside.remove();
            if (kind === "detach-reattach") {
              app.remove();
              state.detachedSeen = !app.isConnected;
              document.body.prepend(app);
              state.reattached += 1;
            }
            app.model = Object.freeze({ ...app.model, selectedKey: null });
            await app.updateComplete;
            await new Promise((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(resolve));
            });
            state.settled = true;
          });
        });
        state.read = () => ({
          oldTitle: title.isConnected,
          oldTimeline: timeline.isConnected,
          blank: Boolean(app.shadowRoot.querySelector("metre-home-stage")),
          active: focusRole(),
          selectionIsBlank: app.model.selectedKey === null,
          unchangedSessions: app.model.sessions === sessions,
          sameComposer: app.shadowRoot.querySelector("metre-composer-bar") === composer &&
            composer.shadowRoot.querySelector("textarea.input") === textarea,
          unchangedDraft: textarea.value === draft,
          writableComposer: !textarea.disabled && !textarea.readOnly,
          scenarioAbsent: app.scenarioSnapshot === null,
          inertHost: !app.model.rpc,
          alive: document.querySelectorAll("metre-app").length === 1 && document.querySelector("metre-app") === app && app.isConnected,
          outsideConnected: outside.isConnected, movedSeen: state.movedSeen, detachedSeen: state.detachedSeen,
          reattached: state.reattached,
        });
        return {
          ...state.read(),
          label: title.textContent.trim(),
          oldText: turn.shadowRoot.querySelector(".message-body")?.textContent ?? null,
        };
      }, caseName);
      assert.equal(setup.label, "合成旧会话");
      assert.equal(setup.oldText, "合成旧消息：新会话里不应再出现。");
      assert.equal(setup.oldTitle, true);
      assert.equal(setup.oldTimeline, true);
      assert.equal(setup.selectionIsBlank, false);
      assert.equal(setup.blank, false);
      for (const flag of ["sameComposer", "unchangedDraft", "writableComposer", "scenarioAbsent", "inertHost", "alive"]) {
        assert.equal(setup[flag], true);
      }
      let tabs = 0;
      for (; tabs < 50; tabs += 1) {
        await page.keyboard.press("Tab");
        if (await page.evaluate(() => window.newSessionFocusFixture.focusRole() === "title")) {
          break;
        }
      }
      assert.ok(tabs < 50, "ordinary Tab did not reach the old session title");
      const capture = async (checkpoint) => {
        const file = width + "-" + phase + "-" + caseName + "-" + checkpoint + ".png";
        const full = path.join(out, file);
        await page.screenshot({ path: full, animations: "disabled", caret: "hide" });
        const png = fs.readFileSync(full);
        assert.ok(png.length >= 33 && pngSignature.equals(png.subarray(0, 8)));
        assert.equal(png.toString("ascii", 12, 16), "IHDR");
        const [actualWidth, actualHeight] = [png.readUInt32BE(16), png.readUInt32BE(20)];
        assert.deepEqual([actualWidth, actualHeight], [width, screenshotHeight]);
        return {
          file, width: actualWidth, height: actualHeight, bytes: png.length,
          sha256: createHash("sha256").update(png).digest("hex"),
        };
      };
      const checkpoints = caseName === "ctrl" || caseName === "meta" ? [await capture("title")] : [];
      const metaKey = caseName === "meta";
      await page.keyboard.press(metaKey ? "Meta+n" : "Control+n");
      await page.waitForFunction(() => window.newSessionFocusFixture.settled);
      const observed = await page.evaluate(() => {
        const { keys, intents, actions, read } = window.newSessionFocusFixture;
        return { keys, intents, actions, writes: window.newSessionFocusWriteAttempts, after: read() };
      });
      assert.deepEqual(observed.intents, [{ oldSelected: true, focus: "title" }]);
      assert.ok(observed.keys.some((key) => key.trusted && key.key === "Tab"));
      assert.deepEqual(observed.keys.filter((entry) => entry.key.toLowerCase() === "n"), [{
        key: "n", trusted: true, ctrl: !metaKey, meta: metaKey, prevented: true, fromTitle: true,
      }]);
      const expectedFocus = caseName === "external-focus" ? "outside"
        : caseName === "external-focus-removed" || caseName === "detach-reattach" || phase === "baseline" ? "document" : "composer";
      assert.deepEqual(observed.after, {
        oldTitle: false, oldTimeline: false, blank: true, active: expectedFocus, selectionIsBlank: true,
        unchangedSessions: true, sameComposer: true, unchangedDraft: true, writableComposer: true,
        scenarioAbsent: true, inertHost: true, alive: true, outsideConnected: caseName === "external-focus",
        movedSeen: caseName === "external-focus" || caseName === "external-focus-removed",
        detachedSeen: caseName === "detach-reattach", reattached: caseName === "detach-reattach" ? 1 : 0,
      });
      checkpoints.push(await capture("blank"));
      const finalLocal = await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { actions: window.newSessionFocusFixture.actions, writes: window.newSessionFocusWriteAttempts,
          after: window.newSessionFocusFixture.read() };
      });
      assert.deepEqual(finalLocal.after, observed.after);
      assert.deepEqual([finalLocal.actions, finalLocal.writes, denied, sockets, errors, downloads, popups],
        [[], [], [], [], [], [], []]);
      records.push({
        width, caseName, tabCount: tabs + 1, setup, ...observed, screenshots: checkpoints,
        routes, denied, sockets, errors, downloads, popups,
      });
    } finally {
      await ctx.close();
    }
  }
  assert.equal(records.length, 10);
  const expectedPngs = [820, 1440].flatMap((width) => cases.flatMap((name) =>
    (name === "ctrl" || name === "meta" ? ["title", "blank"] : ["blank"])
      .map((checkpoint) => width + "-" + phase + "-" + name + "-" + checkpoint + ".png"))).toSorted();
  assert.equal(expectedPngs.length, 14);
  assert.deepEqual(records.flatMap((row) => row.screenshots.map((png) => png.file)).toSorted(), expectedPngs);
  assert.deepEqual(fs.readdirSync(out).toSorted(), expectedPngs);
  const receipt = {
    app: sourceSha, tree: trees[sourceSha], productHistory, parents, productPaths, fields,
    helper, helperRef, helperBlob, workflowBlob,
    runId, runAttempt, phase, browser: browser.version(), records,
  };
  // This pinned workflow uploads PNGs only. Retain the named Capture log for the JSON witness.
  fs.writeFileSync(path.join(out, "metre-new-session-focus-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_NEW_SESSION_FOCUS_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
