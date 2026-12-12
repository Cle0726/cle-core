import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const SHAS = {
  "6b4a283c2ee2ca5bbc05387dcb89dfc65f4f5e3a": {
    role: "stock-red-observed",
    blob: "c2eed23f8e4e781f59114eda0a95bcf28ce7d4de94c7d7234a9a162e648c59f7",
    ordinaryCount: 2,
    completesOnRepeat: 1,
  },
  "a4b19c246cba08b1b6b8b1a6b816d3040c548e4c": {
    role: "candidate",
    blob: "88464e368491de86f1bf9ec8f82f160198d9b6482ba81d6a921fc0ce364f3c2d",
    ordinaryCount: 1,
    completesOnRepeat: 0,
  },
};
assert.equal(process.env.GITHUB_ACTIONS, "true", "run through hosted PR shots");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "do not use a personal/self-hosted desktop");
assert.equal(process.platform, "linux");
assert.equal(process.env.SHOTS_MODE, "bare", "do not start a Gateway or a live Pinkie app");
const outAt = process.argv.indexOf("--out");
assert.ok(outAt >= 0 && typeof process.argv[outAt + 1] === "string");
const out = path.resolve(process.argv[outAt + 1]);
assert.equal(out, path.resolve("shots"), "use the existing scratch shots path");

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 5000 }).trim();
const sha = git("rev-parse", "HEAD");
const pick = SHAS[sha];
assert.ok(pick, "unpinned app head");
git("diff", "--quiet", "HEAD", "--", "apps/metre-web");
const root = path.resolve("apps/metre-web");
const hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
const component = path.join(root, "src/components/composer/metre-composer-bar.ts");
assert.equal(hex(await readFile(component)), pick.blob, "mixed component and runner head");
const helperSHA = hex(await readFile(fileURLToPath(import.meta.url)));
const forbidden = [];
const pageErrors = [];
const receipts = {};
await mkdir(out, { recursive: true });
const server = await createServer({
  root,
  configFile: path.join(root, "vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, hmr: false },
});

let browser;
try {
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address === "object" && address.address === "127.0.0.1");
  const origin = "http://127.0.0.1:" + address.port;
  const fixtureUrl = origin + "/metre/__k8_held_enter_fixture.html";
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 960, height: 680 },
    locale: "zh-CN",
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    const target = new URL(route.request().url());
    if (target.origin !== origin || !["GET", "HEAD"].includes(route.request().method())) {
      forbidden.push("external-or-write-request");
      await route.abort();
      return;
    }
    if (target.href === fixtureUrl) {
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><meta charset=utf-8><link rel=icon href=\"data:,\"><title>Metre synthetic keyboard witness</title><main id=fixture></main>",
      });
      return;
    }
    const module = target.pathname.startsWith("/metre/src/") ||
      target.pathname.startsWith("/metre/node_modules/") ||
      target.pathname.startsWith("/metre/@id/") ||
      target.pathname.startsWith("/metre/@fs/") ||
      target.pathname.startsWith("/metre/@vite/");
    if (!module) {
      forbidden.push("unexpected-loopback-route");
      await route.abort();
      return;
    }
    await route.continue();
  });
  await context.routeWebSocket("**/*", (socket) => {
    forbidden.push("websocket");
    socket.close();
  });
  await context.addInitScript(() => {
    const noNetwork = () => {
      window.__fixtureForbiddenApi++;
      throw new Error("No runtime network APIs in the keyboard-only fixture");
    };
    window.__fixtureForbiddenApi = 0;
    Object.defineProperty(window, "fetch", { value: noNetwork });
    Object.defineProperty(window, "XMLHttpRequest", { value: noNetwork });
    Object.defineProperty(window, "WebSocket", { value: noNetwork });
    Object.defineProperty(window, "EventSource", { value: noNetwork });
    Object.defineProperty(navigator, "sendBeacon", { value: noNetwork });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  page.on("pageerror", () => pageErrors.push("fixture-pageerror"));
  await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    const module = "/metre/src/components/composer/metre-composer-bar.ts";
    await import(module);
    window.__mountKeyboardFixture = async ({ value, sendKey, slash }) => {
      const root = document.querySelector("#fixture");
      const el = document.createElement("metre-composer-bar");
      el.value = value;
      el.sendKey = sendKey;
      if (slash) el.slashCommands = [{ id: "help", label: "查看帮助" }];
      root.replaceChildren(el);
      await el.updateComplete;
      const textarea = el.shadowRoot.querySelector("textarea");
      if (!(textarea instanceof HTMLTextAreaElement)) throw new Error("missing real composer");
      const events = [];
      const intents = [];
      const composition = [];
      for (const type of ["compositionstart", "compositionend"]) {
        textarea.addEventListener(type, (event) => {
          composition.push({ type, trusted: event.isTrusted });
        });
      }
      textarea.addEventListener("keydown", (event) => {
        events.push({
          trusted: event.isTrusted, repeat: event.repeat, key: event.key,
          ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey,
          composing: event.isComposing, keyCode: event.keyCode, prevented: event.defaultPrevented,
        });
      });
      el.addEventListener("metre-composer-submit", (event) => {
        intents.push(event.detail.value);
        event.stopImmediatePropagation();
      });
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      window.__keyboardReceipt = () => ({
        events: events.filter((e) => e.key === "Enter"),
        intents: intents.slice(),
        composition: composition.slice(),
        value: textarea.value,
        menuOpen: !!el.shadowRoot.querySelector("metre-slash-menu-view"),
        notLiveShell: !document.querySelector("metre-app"),
      });
    };
  });
  const snap = () => page.evaluate(() => window.__keyboardReceipt());
  const mount = (value, sendKey = "enter", slash = false) =>
    page.evaluate((args) => window.__mountKeyboardFixture(args), { value, sendKey, slash });

  async function holdEnter(modifier) {
    if (modifier) await page.keyboard.down(modifier);
    try {
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
      if (modifier) await page.keyboard.up(modifier);
    }
    return snap();
  }

  function requireHeld(row, flags, prevented) {
    assert.equal(row.notLiveShell, true);
    assert.equal(row.events.length, 2, "must see the initial keydown and held repeat");
    assert.deepEqual(row.events.map((e) => e.repeat), [false, true], "not a key repeat witness");
    assert.ok(row.events.every((e) => e.trusted && e.prevented === prevented));
    for (const [key, val] of Object.entries(flags)) {
      assert.ok(row.events.every((e) => e[key] === val), "modifier not delivered");
    }
  }

  for (const [name, modifier, flags] of [
    ["plainSend", null, { ctrl: false, meta: false }],
    ["ctrlSend", "Control", { ctrl: true, meta: false }],
    ["metaSend", "Meta", { ctrl: false, meta: true }],
  ]) {
    await mount("合成草稿", modifier ? "modifier-enter" : "enter");
    const row = await holdEnter(modifier);
    requireHeld(row, flags, true);
    assert.deepEqual(row.intents, Array(pick.ordinaryCount).fill("合成草稿"));
    receipts[name] = row;
  }

  await mount("/", "enter", true);
  assert.equal((await snap()).menuOpen, true);
  await page.keyboard.down("Enter");
  try {
    await page.waitForFunction(() => {
      const r = window.__keyboardReceipt();
      return r.value === "/help " && !r.menuOpen && r.intents.length === 0;
    });
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  const afterSlashHold = await snap();
  requireHeld(afterSlashHold, { ctrl: false, meta: false }, true);
  assert.equal(afterSlashHold.intents.length, pick.completesOnRepeat);
  await page.keyboard.press("Enter");
  const afterNewPress = await snap();
  assert.deepEqual(afterNewPress.events.map((e) => e.repeat), [false, true, false]);
  assert.ok(afterNewPress.events.every((e) => e.trusted));
  assert.deepEqual(afterNewPress.intents, Array(pick.completesOnRepeat + 1).fill("/help "));
  receipts.slash = afterNewPress;

  for (const [name, modifier, mode, flags] of [
    ["modifierModePlainNewlines", null, "modifier-enter", { shift: false }],
    ["normalModeShiftNewlines", "Shift", "enter", { shift: true }],
  ]) {
    await mount("合成草稿", mode);
    const row = await holdEnter(modifier);
    requireHeld(row, flags, false);
    assert.equal(row.intents.length, 0);
    assert.equal(row.value, "合成草稿\n\n", "native multiline editing was not witnessed");
    receipts[name] = row;
  }

  await mount("合成草稿");
  const cdp = await context.newCDPSession(page);
  let ime = { status: "native-composition-setup-unavailable" };
  try {
    await cdp.send("Input.imeSetComposition", { text: "拼", selectionStart: 1, selectionEnd: 1 });
    await page.keyboard.press("Enter");
    const row = await snap();
    const witnessed = row.composition.some((e) => e.type === "compositionstart" && e.trusted) &&
      row.events.some((e) => e.trusted && (e.composing || e.keyCode === 229));
    ime = { status: witnessed ? "native-composition-enter-witnessed" : "native-composition-enter-not-witnessed" };
    if (witnessed) {
      assert.deepEqual(row.intents, []);
      assert.ok(row.events.every((e) => !e.prevented));
      ime = { ...ime, events: row.events, composition: row.composition };
    }
  } catch (error) {
    if (error?.name === "AssertionError") throw error;
  } finally {
    await cdp.detach();
  }
  assert.equal(await page.evaluate(() => window.__fixtureForbiddenApi), 0);
  assert.deepEqual(forbidden, []);
  assert.deepEqual(pageErrors, []);
  const result = {
    appSHA: sha, componentSHA: pick.blob, helperSHA, chromium: browser.version(), role: pick.role,
    rendererOnly: true, noRealTransport: true, cases: receipts, ime,
  };
  const numeric = JSON.stringify(result) + "\n";
  await writeFile(path.join(out, "held-enter-" + pick.role + ".json"), numeric);
  await page.evaluate(({ role, cases, imeStatus }) => {
    const text = document.createElement("pre");
    text.textContent = role + "\n" + cases + " synthetic key scenarios\n" + imeStatus;
    document.body.prepend(text);
  }, { role: pick.role, cases: Object.keys(receipts).length, imeStatus: ime.status });
  await page.screenshot({ path: path.join(out, "held-enter-" + pick.role + ".png") });
  console.log("K8_HELD_ENTER_RECEIPT_SHA256=" + hex(numeric));
  console.log(numeric.trim());
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}

