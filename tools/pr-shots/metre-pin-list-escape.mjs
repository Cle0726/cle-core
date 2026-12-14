#!/usr/bin/env node
// Hosted Metre K8-3 evidence for Escape in the pin list (synthetic host).
// Synthetic in-memory records only. Requests, sockets, downloads and mutations are denied.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const script = "tools/pr-shots/metre-pin-list-escape.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = "5f2814a2f24b8ea06822824b094042c30e46328e";
const prior = "7f53eca666993f07ee04aff8c5d5a738764a5978";
const fix = "cbed51e16d90048ab3deb1c07915fe99ba229f57";
const trees = {
  [base]: "fb69bef14f28ca16015c053d81ad69c21205b5e3",
  [prior]: "50656b87fb4920685087bf4254254f4b8a3b0d36",
  [fix]: "4b5d833b588195a721d8380492d028cde4c226ff",
};
const fields = {
  "apps/metre-web/src/components/pin-bar/metre-message-pins.test.ts": [
    "457dd42204fbd19edb184a1024f7f1155b4d8288",
    "3b79d2fa955de481620e26a92253dfcd9874c617",
    "d1dbc6ef8922b1e47dacf4755650062fdb8a52b4",
  ],
  "apps/metre-web/src/components/pin-bar/metre-message-pins.ts": [
    "3ab067846cfd6ee2686bcd8749ff03650851b574",
    "fc11051ce21a9ceb436f59d0801699b949bdb8a0",
    "83b7b2dd2be6c0e3c3e6582474b3f5782678d64f",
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
const productHistory = [base, prior, fix];
assert.equal(git("rev-list", "--parents", "-n", "1", prior), prior + " " + base);
assert.equal(git("rev-list", "--parents", "-n", "1", fix), fix + " " + prior);
const productPaths = Object.keys(fields).toSorted();
for (const [from, to] of [[base, prior], [prior, fix], [base, fix]]) {
  assert.deepEqual(names(from, to), productPaths);
}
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
assert.equal(git("rev-parse", helper + ":" + workflow), workflowBlob);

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
const cases = ["list-focus", "outside-focus"];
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
        if (req.method() === "GET" && url.origin === origin && url.pathname.startsWith("/metre/")) {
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
        Object.defineProperty(window, "pinListEscapeWriteAttempts", { value: attempts });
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
      const setup = await page.evaluate(async () => {
        const startup = document.querySelector("metre-app");
        if (!startup?.scenarioSnapshot) {
          throw new Error("expected isolated bootstrap");
        }
        startup.remove();
        history.replaceState(null, "", "/metre/");
        const app = document.createElement("metre-app");
        const key = "agent:metre:fixture-pin-list-escape";
        const label = "合成置顶会话";
        const pins = Object.freeze([
          Object.freeze({ id: "synthetic-pin-user", role: "user", text: "合成置顶问题", at: 1 }),
          Object.freeze({ id: "synthetic-pin-reply", role: "assistant", text: "合成置顶回复", at: 2 }),
        ]);
        const frozenPins = JSON.stringify(pins);
        const reads = [];
        const storage = Object.freeze({
          getItem: (requested) => {
            reads.push(requested);
            return requested === "pinkie.metre.pins:" + key ? frozenPins : null;
          },
          setItem: () => window.pinListEscapeWriteAttempts.push("pinStorage.setItem"),
          removeItem: () => window.pinListEscapeWriteAttempts.push("pinStorage.removeItem"),
        });
        const model = Object.freeze({
          sessions: Object.freeze([Object.freeze({ key, label })]), selectedKey: key, connection: "connected",
        });
        const items = pins.map((pin, index) => {
          const envelope = Object.freeze({
            id: pin.id, sequence: index + 1, threadId: key,
            kind: pin.role === "user" ? "user_message" : "assistant_message",
            payload: Object.freeze({ text: pin.text }),
          });
          return Object.freeze({ ...envelope, type: "event", envelope });
        });
        app.model = model;
        app.items = items;
        document.body.append(app);
        await app.updateComplete;
        const timeline = app.shadowRoot.querySelector("metre-timeline");
        if (!timeline) {
          throw new Error("expected the actual live timeline");
        }
        timeline.pinStorage = storage;
        await timeline.updateComplete;
        const bar = timeline.shadowRoot.querySelector("metre-message-pins");
        const turns = Array.from(timeline.shadowRoot.querySelectorAll("metre-turn-item"));
        if (!bar || turns.length !== 2) {
          throw new Error("expected a real pin list with two synthetic timeline items");
        }
        await Promise.all([bar.updateComplete, ...turns.map((turn) => turn.updateComplete)]);
        const toggle = bar.shadowRoot.querySelector("button.toggle");
        const outside = turns[0].shadowRoot.querySelector("button.pin");
        if (!toggle || !outside || outside.getAttribute("aria-pressed") !== "true") {
          throw new Error("expected real disclosure toggle and real already-pinned message button");
        }
        const actions = [];
        for (const name of [
          "metre-turn-pin-toggle", "metre-composer-submit", "metre-send-message", "metre-abort-turn",
          "metre-session-rename", "metre-session-jump",
        ]) {
          app.addEventListener(name, (event) => actions.push(event.type), true);
        }
        const refs = { go: null };
        const role = (element) => element === toggle ? "toggle" : element === outside ? "outside"
          : element === refs.go && refs.go !== null ? "row" : "other";
        const focusRole = () => {
          let focused = document.activeElement;
          while (focused?.shadowRoot?.activeElement) {
            focused = focused.shadowRoot.activeElement;
          }
          return role(focused);
        };
        const keys = [];
        const activations = [];
        window.addEventListener("keydown", (event) => {
          if (["Tab", "Enter", "Escape"].includes(event.key)) {
            keys.push({ event, target: role(event.composedPath()[0]) });
          }
        }, true);
        toggle.addEventListener("click", (event) => activations.push(event.isTrusted));
        const read = () => ({
          active: focusRole(),
          expanded: toggle.getAttribute("aria-expanded") === "true",
          rows: Array.from(bar.shadowRoot.querySelectorAll(".list .text"), (node) => node.textContent.trim()),
          sameToggle: toggle.isConnected && bar.shadowRoot.querySelector("button.toggle") === toggle,
          sameRow: refs.go !== null && refs.go.isConnected &&
            bar.shadowRoot.querySelector(".list button.go") === refs.go,
          sameApp: app.isConnected && app.scenarioSnapshot === null && app.model === model &&
            !app.model.rpc && app.model.selectedKey === key && timeline.sessionKey === key &&
            app.shadowRoot.querySelector("metre-timeline") === timeline &&
            timeline.shadowRoot.querySelector("metre-message-pins") === bar,
          unchangedPins: bar.pins.length === pins.length && bar.pins.every((pin, index) =>
            Object.keys(pins[index]).every((name) => pin[name] === pins[index][name])) &&
            outside.getAttribute("aria-pressed") === "true" &&
            timeline.pinStorage === storage &&
            reads.length >= 1 && reads.every((requested) => requested === "pinkie.metre.pins:" + key),
          unchangedThread: timeline.items.length === items.length &&
            timeline.items.every((item, index) => item === items[index]) &&
            turns.every((turn) => turn.isConnected && !turn.shadowRoot.querySelector(".pin-flash")),
        });
        window.pinListEscapeFixture = {
          keys, activations, actions, focusRole, read,
          async recordFirstRow() {
            await bar.updateComplete;
            refs.go = bar.shadowRoot.querySelector(".list button.go");
            return refs.go instanceof HTMLButtonElement;
          },
          async settle() {
            await Promise.all([app.updateComplete, timeline.updateComplete, bar.updateComplete]);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          },
        };
        return { ...read(), label: toggle.textContent.trim() };
      });
      assert.deepEqual(setup, {
        active: "other", expanded: false, rows: [], sameToggle: true, sameRow: false,
        sameApp: true, unchangedPins: true, unchangedThread: true, label: "已置顶 2 条",
      });

      const tabTo = async (target) => {
        for (let count = 1; count <= 50; count += 1) {
          await page.keyboard.press("Tab");
          if (await page.evaluate(() => window.pinListEscapeFixture.focusRole()) === target) {
            return count;
          }
        }
        throw new Error("native Tab did not reach the recorded " + target);
      };
      const toggleTabs = await tabTo("toggle");
      await page.keyboard.press("Enter");
      assert.equal(await page.evaluate(() => window.pinListEscapeFixture.recordFirstRow()), true);
      assert.equal(await page.evaluate(() => window.pinListEscapeFixture.focusRole()), "toggle");
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => window.pinListEscapeFixture.focusRole()), "row");
      const outside = caseName === "outside-focus";
      const outsideTabs = outside ? await tabTo("outside") : 0;
      const before = await page.evaluate(() => window.pinListEscapeFixture.read());
      const shownPins = ["合成置顶问题", "合成置顶回复"];
      assert.deepEqual(before, {
        active: outside ? "outside" : "row", expanded: true, rows: shownPins, sameToggle: true,
        sameRow: true, sameApp: true, unchangedPins: true, unchangedThread: true,
      });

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
      const screenshots = [await capture("before")];
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.pinListEscapeFixture.settle());
      screenshots.push(await capture("after"));
      const observed = await page.evaluate(() => {
        const { keys, activations, actions, read } = window.pinListEscapeFixture;
        return {
          keys: keys.map(({ event, target }) => ({
            key: event.key, target, trusted: event.isTrusted, prevented: event.defaultPrevented,
            modified: event.ctrlKey || event.metaKey || event.altKey || event.shiftKey,
          })),
          activations, actions, after: read(), writes: window.pinListEscapeWriteAttempts,
        };
      });
      const closed = !outside && phase === "candidate";
      const finalFocus = closed ? "toggle" : before.active;
      assert.deepEqual(observed.after, {
        ...before, active: finalFocus, expanded: !closed, sameRow: !closed, rows: closed ? [] : shownPins,
      });
      assert.deepEqual(observed.activations, [true]);
      assert.ok(observed.keys.every((key) => key.trusted && !key.modified));
      assert.equal(observed.keys.filter((key) => key.key === "Tab").length, toggleTabs + 1 + outsideTabs);
      assert.deepEqual(observed.keys[toggleTabs + 1],
        { key: "Tab", target: "toggle", trusted: true, prevented: false, modified: false });
      assert.deepEqual(observed.keys.filter((key) => key.key === "Enter"), [
        { key: "Enter", target: "toggle", trusted: true, prevented: false, modified: false },
      ]);
      assert.deepEqual(observed.keys.filter((key) => key.key === "Escape"), [
        { key: "Escape", target: before.active, trusted: true, prevented: closed, modified: false },
      ]);
      assert.ok(routes.includes("/metre/"));
      assert.deepEqual([observed.actions, observed.writes, denied, sockets, errors, downloads, popups],
        [[], [], [], [], [], [], []]);
      records.push({
        width, caseName, toggleTabs, outsideTabs, setup, before, ...observed, screenshots,
        routes, denied, sockets, errors, downloads, popups,
      });
    } finally {
      await ctx.close();
    }
  }
  assert.equal(records.length, 4);
  assert.equal(new Set(records.flatMap((record) => record.screenshots.map(({ file }) => file))).size, 8);
  const receipt = {
    app: sourceSha, tree: trees[sourceSha], productHistory, helper, helperBlob, workflowBlob,
    runId, runAttempt, phase, browser: browser.version(), records,
  };
  fs.writeFileSync(path.join(out, "metre-pin-list-escape-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log("METRE_PIN_LIST_ESCAPE_RECEIPT=" + JSON.stringify(receipt));
} finally {
  await browser.close();
}
