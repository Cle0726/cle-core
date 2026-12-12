import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const PINS = {
  "bd06bb4e76bd1c6132c61903bda76cb2d35b6737": {
    role: "stock",
    component: "212de0379ced6492a88a2c179a5ef4470e2401c9002ed9a779eafc7acbb6e928",
  },
  "d1c032a8db7f1bf5301c8c3fe7d748f6922af3a6": {
    role: "candidate",
    component: "dd852f254172b97b4495699d4335b1e15fdfb3da175fcd25fd61adcecf40f495",
  },
};

assert.equal(process.env.GITHUB_ACTIONS, "true", "only through hosted PR shots");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted", "no personal/self-hosted machine");
assert.equal(process.platform, "linux");
assert.equal(process.env.SHOTS_MODE, "bare", "no live app/Gateway");
const outAt = process.argv.indexOf("--out");
assert.ok(outAt >= 0 && typeof process.argv[outAt + 1] === "string");
const out = path.resolve(process.argv[outAt + 1]);
assert.equal(out, path.resolve("shots"), "use the existing job scratch");

const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 5000 }).trim();
const appSHA = git("rev-parse", "HEAD");
const pinned = PINS[appSHA];
assert.ok(pinned, "unknown exact app SHA");
git("diff", "--quiet", "HEAD", "--", "apps/metre-web");
const root = path.resolve("apps/metre-web");
const sha = (input) => createHash("sha256").update(input).digest("hex");
const component = path.join(root, "src/components/search/metre-command-palette.ts");
const componentSHA = sha(await readFile(component));
assert.equal(componentSHA, pinned.component, "mixed working source/head");
const helperSHA = sha(await readFile(fileURLToPath(import.meta.url)));
const noBackend = [];
const pageErrors = [];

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
  const fixtureUrl = origin + "/metre/__palette_ime_fixture.html";
  browser = await chromium.launch();

  async function newFixture() {
    const context = await browser.newContext({
      viewport: { width: 960, height: 680 },
      locale: "zh-CN",
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const target = new URL(route.request().url());
      if (target.origin !== origin || !["GET", "HEAD"].includes(route.request().method())) {
        noBackend.push("external-or-write-request");
        await route.abort();
        return;
      }
      if (target.href === fixtureUrl) {
        await route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: '<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><title>Palette IME test</title><main id=fixture style="height:520px;width:100%"></main>',
        });
        return;
      }
      const module = target.pathname.startsWith("/metre/src/") ||
        target.pathname.startsWith("/metre/node_modules/") ||
        target.pathname.startsWith("/metre/@id/") ||
        target.pathname.startsWith("/metre/@fs/") ||
        target.pathname.startsWith("/metre/@vite/");
      if (!module) {
        noBackend.push("unexpected-loopback-route");
        await route.abort();
        return;
      }
      await route.continue();
    });
    await context.routeWebSocket("**/*", async (socket) => {
      noBackend.push("websocket");
      await socket.close();
    });
    await context.addInitScript(() => {
      const blocked = () => {
        window.__paletteForbiddenApi++;
        throw new Error("No runtime networking in palette fixture");
      };
      window.__paletteForbiddenApi = 0;
      for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) {
        Object.defineProperty(window, k, { value: blocked });
      }
      Object.defineProperty(navigator, "sendBeacon", { value: blocked });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", () => pageErrors.push("fixture-pageerror"));
    await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });

    await page.evaluate(async () => {
      await import("/metre/src/components/search/metre-command-palette.ts");
      const fixture = document.querySelector("#fixture");
      const el = document.createElement("metre-command-palette");
      const opener = document.createElement("button");
      opener.type = "button";
      opener.textContent = "打开测试命令面板";
      el.candidates = [
        { id: "fixture-one", kind: "action", label: "alpha拼 one" },
        { id: "fixture-two", kind: "action", label: "alpha拼 two" },
        { id: "fixture-three", kind: "action", label: "alpha拼 three" },
        { id: "fixture-other", kind: "action", label: "beta other" },
      ];
      let trustedOpen = false;
      let closeCount = 0;
      const intents = [];
      opener.addEventListener("click", (event) => {
        trustedOpen = event.isTrusted;
        el.open = true;
      });
      el.addEventListener("metre-command-close", () => {
        closeCount++;
        el.open = false;
      });
      el.addEventListener("metre-command-run", (event) => {
        // Ids are inert. The fixture never wires a command executor.
        intents.push(event.detail.commandId);
      });
      fixture.append(opener, el);
      await el.updateComplete;
      let input;
      let activeComposition = false;
      let sequence = 0;
      const composition = [];
      const keys = [];
      const seen = new WeakMap();
      const about = () => ({
        open: el.open,
        connected: Boolean(input?.isConnected && el.isConnected),
        focused: document.activeElement === el && el.shadowRoot.activeElement === input,
        openerFocused: document.activeElement === opener,
        selected: input?.getAttribute("aria-activedescendant") ?? null,
        value: input?.value ?? null,
        options: Array.from(el.shadowRoot.querySelectorAll('[role="option"]'),
          (option) => option.id),
      });
      window.__paletteObserve = async () => {
        await el.updateComplete;
        input = el.shadowRoot.querySelector('input[role="combobox"]');
        if (!(input instanceof HTMLInputElement)) throw new Error("missing actual palette input");
        for (const type of ["compositionstart", "compositionupdate", "compositionend"]) {
          input.addEventListener(type, (event) => {
            activeComposition = type !== "compositionend";
            composition.push({
              seq: ++sequence, type, trusted: event.isTrusted,
              focused: about().focused, connected: about().connected,
            });
          });
        }
        input.addEventListener("keydown", (event) => {
          if (!["Escape", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
          const now = about();
          const item = {
            seq: ++sequence, trusted: event.isTrusted, key: event.key, keyCode: event.keyCode,
            composing: event.isComposing, compositionActive: activeComposition,
            focusAtCapture: now.focused, connectedAtCapture: now.connected,
            selectedAtCapture: now.selected, reachedAfterLeaf: false, reachedParent: false,
          };
          seen.set(event, item);
          keys.push(item);
        }, { capture: true });
        input.addEventListener("keydown", (event) => {
          const item = seen.get(event);
          if (!item) return;
          item.reachedAfterLeaf = true;
          item.prevented = event.defaultPrevented;
          item.stopped = event.cancelBubble;
          item.closeCountAtLeaf = closeCount;
          item.intentCountAtLeaf = intents.length;
        });
        fixture.addEventListener("keydown", (event) => {
          const item = seen.get(event);
          if (item) item.reachedParent = true;
        });
      };
      window.__paletteSnapshot = async () => {
        // Flush the actual Lit render and its focus-return microtask.
        await el.updateComplete;
        await Promise.resolve();
        return {
          ...about(), trustedOpen, closeCount, intents: [...intents],
          noLiveShell: !document.querySelector("metre-app"),
          forbiddenApis: window.__paletteForbiddenApi,
          keys: keys.map((record) => ({ ...record })),
          composition: composition.map((record) => ({ ...record })),
        };
      };
    });
    const snap = () => page.evaluate(() => window.__paletteSnapshot());
    const closed = await snap();
    assert.equal(closed.open, false);
    assert.equal(await page.getByRole("combobox").count(), 0);
    const opener = page.getByRole("button", { name: "打开测试命令面板", exact: true });
    assert.equal(await opener.count(), 1);
    await opener.click();
    await page.evaluate(() => window.__paletteObserve());
    await page.getByRole("combobox").waitFor();
    await page.waitForFunction(async () => {
      const s = await window.__paletteSnapshot();
      return s.trustedOpen && s.open && s.connected && s.focused;
    });
    await page.keyboard.type("alpha");
    await page.waitForFunction(async () => {
      const s = await window.__paletteSnapshot();
      return s.connected && s.focused && s.value === "alpha" && s.options.length === 3;
    });
    const ready = await snap();
    assert.equal(ready.selected, "metre-command-option-0");
    return { page, snap, context };
  }

  function observedKey(r, key) {
    return r.trusted && r.key === key && r.focusAtCapture && r.connectedAtCapture &&
      r.reachedAfterLeaf && r.reachedParent && !r.stopped;
  }

  function startedAndUpdated(events) {
    const start = events.find((e) => e.type === "compositionstart" && e.trusted && e.focused && e.connected);
    if (!start) return null;
    const update = events.find((e) => e.type === "compositionupdate" && e.trusted && e.focused &&
      e.connected && e.seq > start.seq);
    return update ?? null;
  }

  function compositionNotEndedBetween(events, earlier, later) {
    return !events.some((e) => e.type === "compositionend" && e.seq > earlier && e.seq < later);
  }

  async function annotate(page, status, suffix) {
    await page.evaluate(({ role, status }) => {
      const label = document.createElement("pre");
      label.textContent = role + "\n" + status + "\nsynthetic palette, no commands run";
      label.style.position = "fixed";
      label.style.zIndex = "1001";
      label.style.top = "0";
      label.style.left = "8px";
      label.style.color = "#151515";
      label.style.background = "white";
      document.body.append(label);
    }, { role: pinned.role, status });
    await page.screenshot({
      path: path.join(out, "command-palette-ime-" + pinned.role + "-" + suffix + ".png"),
      animations: "disabled",
    });
  }

  const ordinary = await newFixture();
  let ordinaryReceipt;
  try {
    await ordinary.page.keyboard.press("ArrowUp");
    assert.equal((await ordinary.snap()).selected, "metre-command-option-2");
    await ordinary.page.keyboard.press("ArrowDown");
    assert.equal((await ordinary.snap()).selected, "metre-command-option-0");
    await ordinary.page.keyboard.press("ArrowDown");
    assert.equal((await ordinary.snap()).selected, "metre-command-option-1");
    await ordinary.page.keyboard.press("Enter");
    const intent = await ordinary.snap();
    assert.deepEqual(intent.intents, ["fixture-two"]);
    assert.ok(intent.open && intent.connected && intent.focused);
    await annotate(ordinary.page, "ordinary arrows and inert Enter intent", "ordinary");
    await ordinary.page.keyboard.press("Escape");
    ordinaryReceipt = await ordinary.snap();
    assert.equal(ordinaryReceipt.composition.length, 0);
    assert.deepEqual(ordinaryReceipt.keys.map((k) => k.key), ["ArrowUp", "ArrowDown", "ArrowDown", "Enter", "Escape"]);
    for (const [i, code] of [38, 40, 40, 13, 27].entries()) {
      const item = ordinaryReceipt.keys[i];
      assert.ok(observedKey(item, item.key) && item.keyCode === code &&
        !item.composing && !item.compositionActive && item.prevented);
    }
    assert.ok(!ordinaryReceipt.open && !ordinaryReceipt.connected && !ordinaryReceipt.focused &&
      ordinaryReceipt.openerFocused && ordinaryReceipt.closeCount === 1);
    assert.deepEqual(ordinaryReceipt.intents, ["fixture-two"]);
  } finally {
    await ordinary.context.close();
  }

  const composition = [];
  for (const key of ["Escape", "Enter", "ArrowDown", "ArrowUp"]) {
    const comp = await newFixture();
    const cdp = await comp.context.newCDPSession(comp.page);
    let status = "cdp-composition-setup-unavailable";
    let before;
    let after;
    let selectedForKey = null;
    try {
      let setup = true;
      try {
        await cdp.send("Input.imeSetComposition", { text: "拼", selectionStart: 1, selectionEnd: 1 });
      } catch {
        setup = false;
      }
      if (setup) {
        status = "trusted-composition-start-update-unobserved";
        try {
          await comp.page.waitForFunction(async () => {
            const s = await window.__paletteSnapshot();
            return s.focused && s.connected && s.composition.some((e) =>
              e.type === "compositionupdate" && e.trusted && e.focused && e.connected);
          }, undefined, { timeout: 1300 });
        } catch (error) {
          if (error?.name !== "TimeoutError") throw error;
        }
        before = await comp.snap();
        const update = startedAndUpdated(before.composition);
        if (update && compositionNotEndedBetween(before.composition, update.seq, Infinity) &&
            before.connected && before.focused) {
          assert.equal(before.selected, "metre-command-option-0");
          assert.deepEqual(before.options, [
            "metre-command-option-0", "metre-command-option-1", "metre-command-option-2",
          ]);
          assert.equal(before.closeCount, 0);
          assert.deepEqual(before.intents, []);
          // Real unmodified Chromium key. No synthetic flag or event substitution.
          await comp.page.keyboard.press(key);
          after = await comp.snap();
          status = "trusted-active-composition-key-unobserved";
          const qualified = after.keys.filter((k) => k.key === key && k.trusted && k.focusAtCapture &&
            k.connectedAtCapture && k.seq > update.seq && k.compositionActive &&
            (k.composing || k.keyCode === 229) && compositionNotEndedBetween(after.composition, update.seq, k.seq));
          if (qualified.length) {
            assert.equal(qualified.length, 1, "ambiguous duplicate trusted key");
            assert.equal(after.keys.length, 1, "observed extra key during this isolated gesture");
            const [frame] = qualified;
            assert.ok(observedKey(frame, key));
            assert.equal(frame.selectedAtCapture, before.selected);
            const fixed = pinned.role === "candidate";
            assert.equal(frame.prevented, !fixed);
            assert.equal(frame.closeCountAtLeaf, !fixed && key === "Escape" ? 1 : 0);
            assert.equal(frame.intentCountAtLeaf, !fixed && key === "Enter" ? 1 : 0);
            assert.equal(after.closeCount, !fixed && key === "Escape" ? 1 : 0);
            assert.deepEqual(after.intents, !fixed && key === "Enter" ? ["fixture-one"] : []);
            if (!fixed && key === "Escape") {
              assert.ok(!after.open && !after.connected && !after.focused && after.openerFocused);
            } else {
              assert.ok(after.open && after.connected && after.focused);
            }
            const expectedSelection = !fixed && key === "ArrowDown" ? "metre-command-option-1" :
              !fixed && key === "ArrowUp" ? "metre-command-option-2" : before.selected;
            assert.equal(after.selected, expectedSelection);
            assert.ok(after.value.startsWith("alpha"));
            status = fixed ? "observed-candidate-left-key-to-ime" : "observed-stock-intercepted-key";
            selectedForKey = frame.seq;
          }
        }
      }
      after ??= await comp.snap();
      await annotate(comp.page, key + " " + status, key.toLowerCase());
      composition.push({ key, status, strictlyWitnessed: status.startsWith("observed-"), selectedForKey, before, after });
    } finally {
      await cdp.detach();
      await comp.context.close();
    }
  }

  for (const capture of [ordinaryReceipt, ...composition.map((result) => result.after)]) {
    assert.equal(capture.noLiveShell, true);
    assert.equal(capture.forbiddenApis, 0);
  }
  assert.deepEqual(noBackend, []);
  assert.deepEqual(pageErrors, []);
  const receipt = {
    appSHA, componentSHA, helperSHA, role: pinned.role, chromium: browser.version(),
    noLiveProductCommands: true, noRealTransport: true,
    ordinary: ordinaryReceipt,
    composition,
    strictlyWitnessedKeysOnThisHead: composition.filter((item) => item.strictlyWitnessed).map((item) => item.key),
    pairGate: "only keys witnessed on both exact app heads count; unobserved is not green",
    nativeOperatingSystemImeCertified: false,
  };
  const payload = JSON.stringify(receipt) + "\n";
  await writeFile(path.join(out, "command-palette-ime-" + pinned.role + ".json"), payload);
  console.log("K8_COMMAND_PALETTE_IME_RECEIPT_SHA256=" + sha(payload));
  console.log(payload.trim());
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}
