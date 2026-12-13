#!/usr/bin/env node
// Hosted-only structural/visual witness for a real, isolated MetreAskCard.
// No gateway, shell, modal controller, real profile or synthetic keyboard events.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = "tools/pr-shots/metre-ask-card-button-semantics.mjs";
const APP = "apps/metre-web";
const PRODUCT = APP + "/src/components/approval/metre-ask-card.ts";
const TEST = PRODUCT.replace(/\.ts$/, ".test.ts");
const CSS = APP + "/src/styles/tokens.css";
const CONFIG = APP + "/tsconfig.json";
const BASE = "bff7c6c681644e34f6002bf391017df411efdd4f";
const CANDIDATE = "5abd767a3934ff8a451aecf6d8c5bc01aae5712e";
const PINS = new Map([
  [BASE, ["55950d95b6084027e168d26760167631e8ed4cc7", "6742454a656d0e69d2e69a41bb6c34260001f54c"]],
  [CANDIDATE, ["a1266695d0a1ee356021a99a299f88fc7d77cd44", "a18ba22f74fdb8eafcb6ea8375a0fd0a9b9e8deb"]],
]);
const COMMON = [
  [CSS, "cf3e022d49bbf3507160a6090edb2f448d08de82"],
  [CONFIG, "49e42b27a0c0c93bd2e72a712be3ff6d1cbc3f41"],
  ["pnpm-lock.yaml", "bf3b9ff2ceccbdd1b29a58b0d30b6439694b3ae9"],
];
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
const rev = (ref) => git("rev-parse", "--verify", ref).trim();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const origin = "http://127.0.0.1:18137";
const labels = ["红色", "蓝色"];
const widths = [390, 820];
const shotStates = ["rest", "first-focus", "second-focus"];

function checkProvenance() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.RUNNER_OS, "Linux");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.SHOTS_MODE, "bare");
  assert.deepEqual(process.argv.slice(2), ["--out", "shots"]);
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const head = rev("HEAD"), helper = process.env.GITHUB_SHA;
  assert.match(helper ?? "", /^[a-f0-9]{40}$/);
  assert(PINS.has(head) && event.inputs.sha === head && event.inputs.script === SCRIPT);
  assert.equal(event.inputs.mode, "bare");
  assert.equal(git("hash-object", "--no-filters", SCRIPT).trim(), rev(helper + ":" + SCRIPT));
  assert.equal(git("status", "--porcelain=v1", "--untracked-files=no", "--", APP, "pnpm-lock.yaml").trim(), "");
  if (head === CANDIDATE) {
    assert.deepEqual(git("diff", "--name-only", BASE, head).trim().split("\n").sort(), [PRODUCT, TEST].sort());
  }
  for (const ref of new Set([BASE, head])) {
    for (const [file, blob] of [[PRODUCT, PINS.get(ref)[0]], [TEST, PINS.get(ref)[1]], ...COMMON]) {
      assert.equal(rev(ref + ":" + file), blob);
      if (ref === head) assert.equal(git("hash-object", "--no-filters", file).trim(), blob);
    }
  }
  console.log("PROVENANCE", JSON.stringify({ head, helper, helperSHA256: sha256(fs.readFileSync(path.join(repo, SCRIPT))),
    tree: rev(head + ":" + APP), pins: PINS.get(head), runId: process.env.GITHUB_RUN_ID }));
  return head;
}

// The exact tracked product is the entry, not a copied/reimplemented Lit template.
// On the candidate run, build stock from its immutable Git blob with the SAME
// dependency set, CSS, Chromium, fonts and harness, for a deterministic parity control.
async function bundle(ref) {
  const { build } = await import("esbuild");
  const result = await build({
    absWorkingDir: repo, bundle: true, write: false, format: "iife", platform: "browser",
    conditions: ["browser", "production"], define: { "process.env.NODE_ENV": '"production"' },
    target: "es2022", tsconfigRaw: git("show", ref + ":" + CONFIG),
    stdin: { contents: git("show", ref + ":" + PRODUCT), sourcefile: path.basename(PRODUCT),
      loader: "ts", resolveDir: path.dirname(path.join(repo, PRODUCT)) },
    sourcemap: false, logLevel: "silent", metafile: true,
  });
  assert.equal(result.outputFiles.length, 1);
  const firstParty = Object.keys(result.metafile.inputs).filter((key) => !key.includes("node_modules/"));
  assert(firstParty.length === 1 && firstParty[0].endsWith(PRODUCT), "unexpected first-party dependency: " + firstParty);
  assert(result.outputFiles[0].contents.length > 5000);
  return result.outputFiles[0].text;
}

async function axFor(cdp, tree, selector) {
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: "document.querySelector('metre-ask-card').shadowRoot.querySelector(" + JSON.stringify(selector) + ")",
  });
  assert(result.objectId);
  try {
    const { node } = await cdp.send("DOM.describeNode", { objectId: result.objectId });
    const nodes = tree.filter((n) => n.backendDOMNodeId === node.backendNodeId && !n.ignored);
    assert.equal(nodes.length, 1, "missing or ambiguous AX node for " + selector);
    const n = nodes[0];
    return { id: n.nodeId, parent: n.parentId, children: n.childIds ?? [], role: n.role?.value,
      name: n.name?.value ?? "", focused: !!n.properties?.find((p) => p.name === "focused")?.value?.value };
  } finally {
    await cdp.send("Runtime.releaseObject", { objectId: result.objectId });
  }
}

async function capture(browser, ref, tag, width, built, out) {
  const candidate = ref === CANDIDATE;
  const context = await browser.newContext({ viewport: { width, height: 580 }, deviceScaleFactor: 1,
    colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block", locale: "zh-CN" });
  try {
    const blocked = [], loaded = [], errors = [];
    const css = git("show", ref + ":" + CSS);
    const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<link rel="icon" href="data:,"><title>提问卡</title><style>' + css
      + 'body{margin:0;padding:16px;color:var(--metre-text);background:var(--metre-bg);font-family:var(--metre-sans)}'
      + 'main{max-width:480px;margin:auto}</style></head><body><main></main><script src="/component.js"></script></body></html>';
    const allowed = new Map([
      [origin + "/fixture", ["text/html; charset=utf-8", html]],
      [origin + "/component.js", ["application/javascript; charset=utf-8", built]],
    ]);
    await context.routeWebSocket(/.*/, (ws) => { blocked.push("websocket"); return ws.close(); });
    await context.route("**/*", async (route) => {
      const req = route.request(), hit = allowed.get(req.url());
      if (req.method() !== "GET" || !hit) { blocked.push([req.method(), req.url()]); return route.abort(); }
      loaded.push(req.url());
      return route.fulfill({ status: 200, contentType: hit[0], body: hit[1],
        headers: { "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'" } });
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Accessibility.enable");
    await page.addInitScript(() => {
      window.witness = { keys: [], focus: [], business: [], activations: [], csp: [] };
      for (const type of ["ask-answer", "ask-skip"]) window.addEventListener(type, () => window.witness.business.push(type), true);
      for (const type of ["click", "submit"]) window.addEventListener(type, () => window.witness.activations.push(type), true);
      window.addEventListener("securitypolicyviolation", (e) => window.witness.csp.push(e.violatedDirective));
      window.addEventListener("keydown", (e) => window.witness.keys.push([e.key, e.isTrusted]), true);
    });
    await page.goto(origin + "/fixture", { waitUntil: "load" });
    await page.evaluate(async (options) => {
      await customElements.whenDefined("metre-ask-card");
      const card = document.createElement("metre-ask-card");
      card.question = "选一个颜色"; card.options = options;
      document.querySelector("main").append(card);
      await card.updateComplete; await document.fonts.ready;
      // Native focus transitions between siblings in one shadow root are not
      // exposed at window when target and relatedTarget retarget to one host.
      // Observe at the controls; only real keyboard Tab advances focus below.
      card.shadowRoot.addEventListener("focusin", (event) => {
        const target = event.target;
        if (target.classList?.contains("ask-card__option")) {
          window.witness.focus.push([target.textContent.trim(), event.isTrusted]);
        }
      }, true);
    }, labels);
    const group = ".ask-card__options", opts = [group + " > button:first-child", group + " > button:nth-child(2)"];
    const observations = [];
    for (let state = 0; state < shotStates.length; state++) {
      if (state) await page.keyboard.press("Tab");
      const dom = await page.evaluate(() => {
        const card = document.querySelector("metre-ask-card"), root = card.shadowRoot;
        const elements = [card, ...root.querySelectorAll(".ask-card__question,.ask-card__options,.ask-card__option,.ask-card__freetext-input,.ask-card__btn")];
        return { rects: elements.map((el) => {const {x,y,width,height} = el.getBoundingClientRect(); return [x,y,width,height];}),
          focus: root.activeElement?.textContent?.trim() ?? null,
          labels: Array.from(root.querySelectorAll(".ask-card__option"), (el) => el.textContent.trim()) };
      });
      assert.deepEqual(dom.labels, labels);
      assert.equal(dom.focus, state ? labels[state-1] : null);
      assert.equal(dom.rects.length, 8);
      assert(dom.rects.every(([x,y,w,h]) => x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= width && y+h <= 580));
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const container = await axFor(cdp, nodes, group), choices = [];
      for (const opt of opts) choices.push(await axFor(cdp, nodes, opt));
      console.log("AX_OBSERVED", JSON.stringify({ ref, width, state, container, choices }));
      assert.equal(container.role, candidate ? "group" : "list");
      assert.equal(container.name, "可选答案");
      assert.deepEqual(choices.map((n) => n.role), candidate ? ["button","button"] : ["listitem","listitem"]);
      for (const choice of choices) assert(container.children.includes(choice.id) || choice.parent === container.id, "wrong AX group");
      if (candidate) assert.deepEqual(choices.map((n) => n.name), labels);
      assert.deepEqual(choices.map((n) => n.focused), [state === 1, state === 2]);
      const filename = tag + "-" + width + "-" + shotStates[state] + ".png";
      const png = await page.screenshot({ path: path.join(out, filename), animations: "disabled" });
      const hash = sha256(png);
      console.log("AX_SHOT", JSON.stringify({ ref, filename, sha256: hash, role: container.role, groupName: container.name,
        options: choices.map(({role, name, focused}) => ({role, name, focused})), dom }));
      observations.push({ dom, hash });
    }
    const audit = await page.evaluate(() => ({ ...window.witness, sessionKeys: sessionStorage.length, localKeys: localStorage.length }));
    assert.deepEqual(audit.keys, [["Tab", true], ["Tab", true]]);
    assert.deepEqual(audit.focus, labels.map((label) => [label, true]));
    assert.deepEqual(audit.business, []); assert.deepEqual(audit.activations, []);
    assert.deepEqual(audit.csp, []); assert.deepEqual(blocked, []); assert.deepEqual(errors, []);
    assert.equal(audit.sessionKeys, 0); assert.equal(audit.localKeys, 0);
    assert.deepEqual(loaded, Array.from(allowed.keys()));
    console.log("AUDIT", JSON.stringify({ ref, tag, width, loaded, blocked, errors, audit }));
    return observations;
  } finally { await context.close(); }
}

const head = checkProvenance();
const out = path.join(repo, "shots"); fs.mkdirSync(out, {recursive:true});
const refs = head === BASE ? [[BASE, "stock"]] : [[BASE, "stock-control"], [CANDIDATE, "candidate"]];
const targets = [];
for (const [ref, tag] of refs) targets.push([ref, tag, await bundle(ref)]);
const { chromium } = await import("playwright");
const browser = await chromium.launch({headless: true});
try {
  console.log("CHROMIUM", browser.version());
  for (const width of widths) {
    let stock;
    for (const [ref, tag, built] of targets) {
      const observation = await capture(browser, ref, tag, width, built, out);
      if (ref === BASE) stock = observation;
      else {
        assert.deepEqual(observation, stock, "same-host screenshot bytes or geometry/focus differ");
        console.log("VISUAL_PARITY", JSON.stringify({width, states:shotStates, sha256:observation.map((row) => row.hash)}));
      }
    }
  }
} finally { await browser.close(); }
