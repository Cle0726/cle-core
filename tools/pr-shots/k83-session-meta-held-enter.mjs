/* Hosted proof only. No gateway, repository diff, live sockets or local HTTP server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const stock = "acc9fc7ed986199acbda60ef417edb00c94e9c85";
const candidate = "1f7e5b1259edba5b2079f9df72b3d8b0e7ba3492";
const leaf = "apps/metre-web/src/components/session-meta/metre-session-meta.ts";
const helper = "tools/pr-shots/k83-session-meta-held-enter.mjs";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.SHOTS_MODE, "bare");
const head = git("rev-parse", "HEAD");
assert.ok([stock, candidate].includes(head), "wrong product head");
const green = head === candidate;
assert.equal(git("rev-parse", head + ":" + leaf), green
  ? "7467fb1a3ae6c225494f7f0983e8e510008b2543" : "0ab24df9a166928999bca368ba18a7e6894800f7");
for (const [file, blob] of [
  ["apps/metre-web/src/components/metre-app.ts", "d2bd1cd9cbe1efa9d7544342e56999293881a29d"],
  ["apps/metre-web/src/main.ts", "107d5ba58a2be6ad4bced3442a50e505a38bafae"],
]) assert.equal(git("rev-parse", head + ":" + file), blob);
const workflowHead = process.env.GITHUB_SHA;
assert.match(workflowHead, /^[a-f0-9]{40}$/);
assert.equal(git("rev-parse", workflowHead + ":.github/workflows/pr-shots.yml"),
  "b253e7f045362eb642041dd27b5e2374ef8cfe12");
const helperBlob = git("rev-parse", workflowHead + ":" + helper);
assert.equal(git("hash-object", "--no-filters", helper), helperBlob);
assert.equal(git("status", "--porcelain", "--untracked-files=all", "--", "apps/metre-web"), "");
assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
const out = path.join(root, "shots");
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(path.join(os.tmpdir(), "metre-title-repeat-"));
const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: os.tmpdir(), CI: "true" };
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", dist],
  { cwd: path.join(root, "apps/metre-web"), stdio: "inherit", env: buildEnv });

// Only a fixed entry URL and the ordinary, locally generated Vite assets may be read.
const origin = "https://title-repeat-fixture.invalid";
const mime = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".woff": "font/woff",
  ".svg": "image/svg+xml", ".png": "image/png" };
const assets = new Map();
for (const entry of readdirSync(path.join(dist, "assets"), { withFileTypes: true })) {
  if (entry.isFile() && /^[A-Za-z0-9_.-]+$/.test(entry.name) && mime[path.extname(entry.name)]) {
    assets.set("/metre/assets/" + entry.name, path.join(dist, "assets", entry.name));
  }
}
const blocked = [], errors = [], shots = [], evidence = [];
const label = "合成标题 · Alpha", key = "fixture:clean-alpha";
const browser = await chromium.launch({ headless: true, env: buildEnv });
try {
  for (const [width, height] of [[1024, 700], [1440, 900]]) {
    const size = width + "x" + height;
    const entryUrl = origin + "/metre/?scenario=mw-home-recap&theme=day&viewport=" + size;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
      reducedMotion: "reduce", colorScheme: "light", serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() === "GET" && req.isNavigationRequest() && req.url() === entryUrl) {
        return route.fulfill({ contentType: "text/html", body: readFileSync(path.join(dist, "index.html")) });
      }
      const asset = assets.get(url.pathname);
      if (req.method() === "GET" && url.origin === origin && !url.search && asset && !req.isNavigationRequest()) {
        return route.fulfill({ contentType: mime[path.extname(asset)], body: readFileSync(asset) });
      }
      if (req.method() === "GET" && req.url() === origin + "/favicon.ico" && !req.isNavigationRequest()) {
        return route.fulfill({ status: 204, body: "" });
      }
      blocked.push({ method: req.method(), type: req.resourceType(), path: url.pathname });
      return route.abort();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      blocked.push({ type: "websocket" });
      return socket.close({ code: 1000, reason: "static fixture" });
    });
    await context.addInitScript(() => {
      const denied = [], intents = [], keys = [], edits = [];
      window.__titleInputAudit = { denied, intents, keys, edits };
      const no = (name) => function() { denied.push(name); throw Error("disabled: " + name); };
      for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]) {
        Object.defineProperty(window, name, { value: no(name) });
      }
      Object.defineProperty(navigator, "sendBeacon", { value: no("beacon") });
      for (const name of ["setItem", "removeItem", "clear"]) {
        Object.defineProperty(Storage.prototype, name, { value: no("storage:" + name) });
      }
      // Safety net: never allow any title intent to reach live-shell listeners.
      for (const type of ["metre-session-meta-rename", "metre-session-rename"]) {
        window.addEventListener(type, (e) => { e.stopImmediatePropagation(); intents.push(e.type); }, true);
      }
      const role = (e) => {
        const node = e.composedPath()[0];
        return node?.matches?.(".title-text") ? "title" : node?.matches?.(".title-input") ? "editor" : "other";
      };
      for (const type of ["keydown", "keyup"]) {
        window.addEventListener(type, (e) => keys.push({ type, key: e.key, repeat: e.repeat, trusted: e.isTrusted,
          role: role(e) }), true);
      }
      for (const type of ["beforeinput", "input"]) {
        window.addEventListener(type, (e) => { if (role(e) === "editor") edits.push(e.type); }, true);
      }
    });
    for (const mode of ["open-held", "finish-held", "normal"]) {
      const page = await context.newPage();
      page.on("pageerror", (err) => errors.push(String(err)));
      await page.goto(entryUrl, {waitUntil:"domcontentloaded"});
      await page.waitForFunction(() => Boolean(window.Pinkie?.metreWeb?.ready));
      const app = page.locator("metre-app");
      await app.evaluate(async (el, {key, label}) => {
        // main's documented scenario bootstrap returned before gateway setup. Do not bootstrap again.
        // Remove only the in-memory query snapshot. The genuine production rendering branch owns the card.
        if (!el.scenarioSnapshot || el.model.rpc) throw Error("expected isolated scenario bootstrap");
        history.replaceState(null, "", "/metre/");
        el.scenarioSnapshot = null;
        el.model = { sessions: [{ key, label }], selectedKey: null, connection: "connected" };
        await el.updateComplete;
        if (el.scenarioSnapshot || el.shadowRoot.querySelector("metre-session-meta")) throw Error("unexpected initial card");
        el.model = { ...el.model, selectedKey: key };
        await el.updateComplete;
        const meta = el.shadowRoot.querySelector("metre-session-meta");
        if (!meta || !meta.isConnected || el.model.rpc || meta.model.title !== label) throw Error("live card missing");
        await meta.updateComplete;
        window.__titleParts = { app: el, meta, originalEditor: null };
      }, {key, label});
      const title = app.locator('metre-session-meta .title-text');
      assert.equal(await title.count(), 1);
      await title.scrollIntoViewIfNeeded();
      await title.focus(); // setup only; every interaction below comes through Chromium's keyboard
      const snap = () => page.evaluate(async () => {
        const {app, meta} = window.__titleParts, audit = window.__titleInputAudit;
        await meta.updateComplete; await app.updateComplete;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (app.scenarioSnapshot || app.shadowRoot.querySelector("metre-session-meta") !== meta || app.model.rpc)
          throw Error("consumer/port changed");
        const root = meta.shadowRoot, input = root.querySelector(".title-input"), trigger = root.querySelector(".title-text");
        if (input && !window.__titleParts.originalEditor) window.__titleParts.originalEditor = input;
        const active = root.activeElement, bounds = active?.getBoundingClientRect();
        const x=bounds ? bounds.left+bounds.width/2 : -1, y=bounds ? bounds.top+bounds.height/2 : -1;
        const top = root.elementFromPoint(x,y);
        return {active: active===input && input ? "editor" : active===trigger && trigger ? "title" : "other",
          sameEditor: !!input && window.__titleParts.originalEditor === input,
          value: input?.value ?? trigger?.textContent?.trim() ?? null, modelTitle:meta.model.title, selectedKey:app.model.selectedKey,
          visible: !!active && (active===top || active.contains(top)), inputs: [...audit.edits], intents: [...audit.intents],
          denied:[...audit.denied], keys:[...audit.keys]};
      });
      let state = await snap(), expected = [];
      const observe = async (step, want, sameEditor) => {
        state = await snap();
        assert.equal(state.active, want, mode+" "+step+" focus");
        if (sameEditor !== undefined) assert.equal(state.sameEditor,sameEditor);
        assert.ok(state.visible, "focused control obscured");
        assert.equal(state.value, label);assert.equal(state.modelTitle,label);assert.equal(state.selectedKey,key);
        assert.deepEqual(state.inputs,[]);assert.deepEqual(state.intents,[]);assert.deepEqual(state.denied,[]);
        assert.deepEqual(state.keys,expected);
        evidence.push({size,mode,step,...state});
      };
      const transition = async (direction, keyName, role, repeat, nextRole, step, sameEditor) => {
        assert.equal(state.active, role, mode+" "+step+" prior focus");
        expected = [...expected,{type: direction==="down"?"keydown":"keyup",key:keyName==="Space"?" ":keyName,role,repeat,trusted:true}];
        await page.keyboard[direction](keyName);
        await observe(step,nextRole,sameEditor);
      };
      const tap = async (keyName, from, to, step) => {
        await transition("down",keyName,from,false,to,step+"-down");
        await transition("up",keyName,to,false,to,step+"-up");
      };
      const capture = async (stage) => {
        const filename=size+"-"+mode+"-"+stage+".png";
        const bytes=await page.screenshot({path:path.join(out,filename),animations:"disabled",caret:"hide"});
        assert.equal(bytes.readUInt32BE(16),width);assert.equal(bytes.readUInt32BE(20),height);
        const hash=sha256(bytes);assert.equal(hash,sha256(readFileSync(path.join(out,filename))));
        shots.push({filename,size:bytes.length,sha256:hash});
      };
      await observe("setup","title");
      if (mode==="open-held") {
        await transition("down","Enter","title",false,"editor","open",true);
        await transition("down","Enter","editor",true,green?"editor":"title","physical-repeat",green);
        await capture("repeat");
        await transition("up","Enter",green?"editor":"title",false,green?"editor":"title","clean-release",green);
        await capture("release");
      } else if (mode==="finish-held") {
        await tap("Space","title","editor","open-with-space");
        await transition("down","Enter","editor",false,"title","finish");
        await transition("down","Enter","title",true,green?"title":"editor","physical-repeat",false);
        await capture("repeat");
        await transition("up","Enter",green?"title":"editor",false,green?"title":"editor","clean-release",false);
        await capture("release");
      } else {
        await tap("Enter","title","editor","enter-open");
        await tap("Escape","editor","title","escape-cancel");
        await tap("Space","title","editor","space-open");
        await tap("Enter","editor","title","enter-finish");
        await capture("controls");
      }
      await page.close();
    }
    await context.close();
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);assert.equal(shots.length,10);
  console.log(JSON.stringify({ head, workflowHead, helperBlob, browser:browser.version(), blocked, errors, evidence, shots,
    scope:"Clean synthetic title on built production Lit consumer, no live transport or mutation. Chromium trusted repeat (not a physical-device test)."}));
} finally { await browser.close(); }
