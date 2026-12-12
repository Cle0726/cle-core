import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const PINS = {
  "4a982d3060153c60647bedff59c18c4ac2b6eef3": {
    role: "baseline",
    component: "c5f0eb9676caec04c3b36b3714e7d44b7c8d3bece1bbcd3b282d8be52477e490",
  },
  "e10de3ac51f6ec8f7edd00e97c474aee6ff80673": {
    role: "candidate",
    component: "40a168a36f8d39c1a3d24e7d9ec794e1d09d90095e844597301427b41aa2fe17",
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
const component = path.join(root, "src/components/sidebar/metre-sidebar-panel.ts");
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
  const fixtureUrl = origin + "/metre/__sidebar_filter_ime_fixture.html";
  browser = await chromium.launch();

  async function newFixture({ rowMenu = false, search = true } = {}) {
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
          body: '<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><title>Sidebar IME test</title><main id=fixture style="height:520px;width:340px"></main>',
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
        window.__sidebarForbiddenApi++;
        throw new Error("No runtime networking in sidebar fixture");
      };
      window.__sidebarForbiddenApi = 0;
      for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) {
        Object.defineProperty(window, k, { value: blocked });
      }
      Object.defineProperty(navigator, "sendBeacon", { value: blocked });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", () => pageErrors.push("fixture-pageerror"));
    await page.goto(fixtureUrl, { waitUntil: "domcontentloaded" });

    await page.evaluate(async (preserveRowDuringComposition) => {
      const sidebarModule = "/metre/src/components/sidebar/metre-sidebar-panel.ts";
      const stateModule = "/metre/src/state/session-tree-store.ts";
      await import(sidebarModule);
      const { buildSessionTree } = await import(stateModule);
      const fixture = document.querySelector("#fixture");
      const el = document.createElement("metre-sidebar-panel");
      // Only ordinary passive host-supplied rows. The fixture never sets
      // searchExpanded, keyword, focus, filter, active row or IME flags.
      el.roots = buildSessionTree([
        {
          key: "agent:fixture:alpha",
          label: preserveRowDuringComposition ? "Alpha拼 synthetic" : "Alpha synthetic",
          updatedAt: 300,
        },
        { key: "agent:fixture:beta", label: "Beta synthetic", updatedAt: 200 },
      ]);
      fixture.replaceChildren(el);
      await el.updateComplete;
      const input = el.shadowRoot.querySelector('input[aria-label="筛选会话"]');
      assertLocal(input instanceof HTMLInputElement, "missing real filter input");
      function assertLocal(ok, message) {
        if (!ok) throw new Error(message);
      }

      let activeComposition = false;
      let sequence = 0;
      const composition = [];
      const escapes = [];
      const menuEscapes = [];
      const actionIntents = [];
      for (const type of [
        "metre-sidebar-select", "metre-sidebar-toggle-pin", "metre-sidebar-toggle-archive",
        "metre-sidebar-rename", "metre-sidebar-delete",
      ]) {
        fixture.addEventListener(type, () => actionIntents.push(type));
      }
      const alphaMore = () => el.shadowRoot.querySelector('.more-btn[data-key="agent:fixture:alpha"]');
      const menuElement = () => el.shadowRoot.querySelector(".context-menu");
      const active = () => el.shadowRoot.activeElement;
      const moreIsVisible = () => {
        const element = alphaMore();
        return Boolean(element && element.getClientRects().length > 0 &&
          getComputedStyle(element).visibility === "visible");
      };
      const alphaRowIsHovered = () => Boolean(alphaMore()?.closest(".row")?.matches(":hover"));
      const captured = new WeakMap();
      const about = () => ({
        connected: input.isConnected && el.isConnected,
        focused: document.activeElement === el && el.shadowRoot.activeElement === input,
        value: input.value,
        expanded: !!input.closest(".filter-row--expanded"),
        visibleRows: el.shadowRoot.querySelectorAll(".row-main").length,
        menuVisible: Boolean(menuElement()),
        menuFocused: Boolean(active()?.closest(".context-menu")),
        moreExpanded: alphaMore()?.getAttribute("aria-expanded") === "true",
        moreFocused: Boolean(alphaMore() && active() === alphaMore()),
        moreVisible: moreIsVisible(),
        rowHovered: alphaRowIsHovered(),
      });

      for (const type of ["compositionstart", "compositionupdate", "compositionend"]) {
        input.addEventListener(type, (event) => {
          activeComposition = type !== "compositionend";
          composition.push({
            seq: ++sequence, type, trusted: event.isTrusted,
            focus: about().focused, connected: about().connected,
          });
        });
      }
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        const record = {
          seq: ++sequence,
          trusted: event.isTrusted, key: event.key, keyCode: event.keyCode,
          composing: event.isComposing, observedCompositionActive: activeComposition,
          focusAtCapture: about().focused, connectedAtCapture: about().connected,
          menuAtCapture: about().menuVisible, moreExpandedAtCapture: about().moreExpanded,
          reachedAfterLeaf: false, reachedParent: false, reachedDocument: false,
        };
        captured.set(event, record);
        escapes.push(record);
      }, { capture: true });
      input.addEventListener("keydown", (event) => {
        const record = captured.get(event);
        if (!record) return;
        record.reachedAfterLeaf = true;
        record.defaultPrevented = event.defaultPrevented;
        record.propagationStopped = event.cancelBubble;
        record.focusAfterLeaf = about().focused;
      });
      fixture.addEventListener("keydown", (event) => {
        const record = captured.get(event);
        if (record) record.reachedParent = true;
      });
      document.addEventListener("keydown", (event) => {
        const record = captured.get(event);
        if (record) record.reachedDocument = true;
      }, { passive: true });
      document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        const item = event.composedPath().find((target) =>
          target instanceof HTMLButtonElement && target.matches(".context-menu-item"));
        if (!item) return;
        menuEscapes.push({
          trusted: event.isTrusted, keyCode: event.keyCode, composing: event.isComposing,
          focusedItem: active() === item, itemConnected: item.isConnected,
          hadMenu: Boolean(menuElement()?.contains(item)),
        });
      }, { capture: true, passive: true });
      window.__sidebarSnapshot = () => ({
        ...about(), escapes: escapes.map((item) => ({ ...item })),
        composition: composition.map((item) => ({ ...item })),
        menuEscapes: menuEscapes.map((item) => ({ ...item })), actionIntents: [...actionIntents],
        notLiveShell: !document.querySelector("metre-app"),
        forbiddenApis: window.__sidebarForbiddenApi,
      });
      window.__sidebarSettledSnapshot = async () => {
        await el.updateComplete;
        await Promise.resolve();
        return window.__sidebarSnapshot();
      };
    }, rowMenu);
    const snap = () => page.evaluate(() => window.__sidebarSettledSnapshot());
    const unopened = await snap();
    assert.equal(unopened.expanded, false);
    assert.equal(unopened.visibleRows, 2);
    const panel = page.locator("metre-sidebar-panel");
    if (rowMenu) {
      const row = panel.locator('.row-main[data-key="agent:fixture:alpha"]');
      assert.equal(await row.count(), 1);
      await row.hover();
      const menuButton = panel.locator('.more-btn[data-key="agent:fixture:alpha"]');
      assert.equal(await menuButton.count(), 1);
      assert.equal(await menuButton.getAttribute("aria-label"), "会话操作");
      assert.equal(await menuButton.getAttribute("aria-haspopup"), "menu");
      assert.ok(await menuButton.evaluate((button) => button instanceof HTMLButtonElement && button.type === "button"));
      await menuButton.click();
      await page.waitForFunction(() => {
        const s = window.__sidebarSnapshot();
        return s.menuVisible && s.moreExpanded && s.menuFocused;
      });
    }
    if (!search) return { page, snap, context };
    // User-visible path only: a real Chromium click opens and focuses search,
    // then actual trusted typing locally reduces the passive fixture rows.
    const opener = page.locator("metre-sidebar-panel").locator(".top-icons-group")
      .getByRole("button", { name: "搜索", exact: true });
    assert.equal(await opener.count(), 1, "one actual sidebar top search opener");
    assert.equal(await opener.getAttribute("aria-label"), "搜索");
    assert.ok(await opener.evaluate((button) => button instanceof HTMLButtonElement && button.type === "button"));
    await opener.click();
    await page.waitForFunction(() => {
      const s = window.__sidebarSnapshot();
      return s.connected && s.focused && s.expanded;
    });
    await page.keyboard.type("alpha");
    await page.waitForFunction(() => {
      const s = window.__sidebarSnapshot();
      return s.connected && s.focused && s.value === "alpha" && s.visibleRows === 1;
    });
    if (rowMenu) {
      const inside = await snap();
      assert.ok(inside.menuVisible && inside.moreExpanded && !inside.menuFocused && inside.focused,
        "real inside search interaction must leave the row menu up and keyboard at the filter");
    }
    return { page, snap, context };
  }

  const ordinary = await newFixture();
  await ordinary.page.keyboard.press("Escape");
  const ordinaryReceipt = await ordinary.snap();
  const [plain] = ordinaryReceipt.escapes;
  assert.equal(ordinaryReceipt.escapes.length, 1);
  assert.equal(ordinaryReceipt.composition.length, 0);
  assert.ok(plain.trusted && plain.key === "Escape" && plain.keyCode === 27 &&
    !plain.composing && !plain.observedCompositionActive && plain.focusAtCapture &&
    plain.connectedAtCapture && plain.reachedAfterLeaf);
  assert.equal(plain.defaultPrevented, false);
  assert.equal(plain.propagationStopped, true);
  assert.equal(plain.reachedParent, false);
  assert.equal(plain.reachedDocument, false);
  assert.equal(plain.focusAfterLeaf, false);
  assert.ok(ordinaryReceipt.connected && !ordinaryReceipt.focused && ordinaryReceipt.expanded &&
    ordinaryReceipt.value === "alpha" && ordinaryReceipt.visibleRows === 1);

  const comp = await newFixture();
  const cdp = await comp.context.newCDPSession(comp.page);
  let imeSetup = true;
  let imeReceipt;
  let compositionStatus = "composition-setup-unavailable";
  try {
    try {
      await cdp.send("Input.imeSetComposition", { text: "拼", selectionStart: 1, selectionEnd: 1 });
    } catch {
      imeSetup = false;
    }

    if (imeSetup) {
      try {
        await comp.page.waitForFunction(() => {
          const { composition, connected, focused } = window.__sidebarSnapshot();
          return connected && focused && composition.some((event) =>
            event.type === "compositionupdate" && event.trusted && event.focus && event.connected);
        }, undefined, { timeout: 1500 });
      } catch (error) {
        if (error?.name !== "TimeoutError") throw error;
      }
      const opened = await comp.snap();
      const start = opened.composition.find((event) =>
        event.type === "compositionstart" && event.trusted && event.focus && event.connected);
      const update = opened.composition.find((event) =>
        event.type === "compositionupdate" && event.trusted && event.focus && event.connected &&
        start && event.seq > start.seq);
      const active = update && !opened.composition.some((event) =>
        event.type === "compositionend" && event.seq > update.seq);
      assert.ok(opened.connected && opened.focused);
      if (!active) {
        compositionStatus = "composition-start-update-unobserved";
      } else {
        // Normal unmodified Escape, not a protocol-injected fake key code.
        await comp.page.keyboard.press("Escape");
        imeReceipt = await comp.snap();
        const key = imeReceipt.escapes.find((event) =>
          event.key === "Escape" && event.trusted && event.focusAtCapture &&
          event.connectedAtCapture && event.seq > update.seq && event.observedCompositionActive &&
          (event.composing || event.keyCode === 229));
        if (!key) {
          compositionStatus = "trusted-composing-escape-unobserved";
        } else {
          assert.equal(imeReceipt.escapes.length, 1, "multiple possible key events");
          assert.ok(key.reachedAfterLeaf);
          assert.equal(key.defaultPrevented, false);
          assert.ok(imeReceipt.connected && imeReceipt.value.startsWith("alpha"));
          // Both follow-up heads already contain the original #808 filter fix.
          assert.equal(key.focusAfterLeaf, true);
          assert.equal(imeReceipt.focused, true);
          assert.equal(key.reachedParent, true);
          assert.equal(key.reachedDocument, true);
          assert.equal(key.propagationStopped, false);
          compositionStatus = "observed-basic-filter-preserved-focus";
        }
      }
    }
    imeReceipt ??= await comp.snap();
    // Preserve the screenshot from this path even if no key was observable,
    // with an explicit status so a screen cannot make the absent trace green.
    await comp.page.evaluate(({ role, status }) => {
      const label = document.createElement("pre");
      label.textContent = role + "\n" + status + "\nsynthetic sidebar only";
      document.body.prepend(label);
    }, { role: pinned.role, status: compositionStatus });
    await comp.page.screenshot({ path: path.join(out, "sidebar-filter-ime-" + pinned.role + ".png") });
  } finally {
    if (imeSetup) {
      await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 }).catch(() => {});
    }
    await cdp.detach();
  }

  function safeSynthetic(receipt) {
    assert.equal(receipt.notLiveShell, true);
    assert.equal(receipt.forbiddenApis, 0);
    assert.deepEqual(receipt.actionIntents, []);
  }

  const menuOrdinary = await newFixture({ rowMenu: true, search: false });
  let menuOrdinaryReceipt;
  try {
    await menuOrdinary.page.keyboard.press("Escape");
    menuOrdinaryReceipt = await menuOrdinary.snap();
    assert.equal(menuOrdinaryReceipt.menuEscapes.length, 1);
    const [menuKey] = menuOrdinaryReceipt.menuEscapes;
    assert.ok(menuKey.trusted && menuKey.keyCode === 27 && !menuKey.composing &&
      menuKey.focusedItem && menuKey.hadMenu && menuKey.itemConnected);
    assert.ok(!menuOrdinaryReceipt.menuVisible && !menuOrdinaryReceipt.moreExpanded &&
      menuOrdinaryReceipt.moreFocused);
    safeSynthetic(menuOrdinaryReceipt);
  } finally {
    await menuOrdinary.context.close();
  }

  async function runReachableMenuCase(hover) {
    const withMenu = await newFixture({ rowMenu: true });
    const menuCdp = await withMenu.context.newCDPSession(withMenu.page);
    if (hover) {
      // A real pointer move outside the popup keeps the row actions visible on
      // close, without clicking, selecting a row or moving the filter focus.
      const row = withMenu.page.locator("metre-sidebar-panel")
        .locator('.row-main[data-key="agent:fixture:alpha"]');
      assert.equal(await row.count(), 1);
      await row.hover({ position: { x: 28, y: 9 } });
    }
    const fixtureReady = await withMenu.snap();
    assert.ok(fixtureReady.focused && fixtureReady.menuVisible && fixtureReady.moreExpanded);
    assert.equal(fixtureReady.rowHovered, hover, "observe actual row hover, never force CSS or focus");
    assert.equal(fixtureReady.moreVisible, true);
    let comboSetup = true;
    let menuCompositionStatus = "row-menu-composition-setup-unavailable";
    let menuBefore;
    let menuAfter;
    try {
      try {
        await menuCdp.send("Input.imeSetComposition", { text: "拼", selectionStart: 1, selectionEnd: 1 });
      } catch {
        comboSetup = false;
      }
      if (comboSetup) {
        try {
          await withMenu.page.waitForFunction(() => {
            const s = window.__sidebarSnapshot();
            return s.connected && s.focused && s.menuVisible && s.moreExpanded &&
              s.composition.some((event) => event.type === "compositionupdate" &&
                event.trusted && event.focus && event.connected);
          }, undefined, { timeout: 1500 });
        } catch (error) {
          if (error?.name !== "TimeoutError") throw error;
        }
        menuBefore = await withMenu.snap();
        assert.ok(menuBefore.connected && menuBefore.focused && menuBefore.expanded &&
          menuBefore.menuVisible && menuBefore.moreExpanded && !menuBefore.moreFocused);
        assert.equal(menuBefore.visibleRows, 1, "composed query must retain the alpha row trigger");
      assert.equal(menuBefore.rowHovered, hover);
      assert.equal(menuBefore.moreVisible, true);
        safeSynthetic(menuBefore);
        const start = menuBefore.composition.find((event) =>
          event.type === "compositionstart" && event.trusted && event.focus && event.connected);
        const update = menuBefore.composition.find((event) =>
          event.type === "compositionupdate" && event.trusted && event.focus && event.connected &&
          start && event.seq > start.seq);
        const active = update && !menuBefore.composition.some((event) =>
          event.type === "compositionend" && event.seq > update.seq);
        if (!active) {
          menuCompositionStatus = "row-menu-trusted-composition-start-update-unobserved";
        } else {
          await withMenu.page.keyboard.press("Escape");
          menuAfter = await withMenu.snap();
          const candidates = menuAfter.escapes.filter((event) =>
            event.key === "Escape" && event.trusted && event.focusAtCapture &&
            event.connectedAtCapture && event.seq > update.seq &&
            event.menuAtCapture && event.moreExpandedAtCapture && event.observedCompositionActive &&
            (event.composing || event.keyCode === 229) && !menuAfter.composition.some((entry) =>
              entry.type === "compositionend" && entry.seq > update.seq && entry.seq < event.seq));
          if (!candidates.length) {
            menuCompositionStatus = "row-menu-trusted-active-composition-escape-unobserved";
          } else {
            assert.equal(candidates.length, 1, "ambiguous row-menu Escape");
            assert.equal(menuAfter.escapes.length, 1, "extra key in isolated Escape gesture");
            const [key] = candidates;
            assert.ok(key.reachedAfterLeaf && key.focusAfterLeaf && key.reachedParent && key.reachedDocument,
              "the original filter guard and true document delivery must both be observed");
            assert.equal(key.defaultPrevented, false);
            assert.equal(key.propagationStopped, false);
            const fixed = pinned.role === "candidate";
            console.log("K8_SIDEBAR_ROW_MENU_FOCUS_OBSERVATION=" + JSON.stringify({
              role: pinned.role, hovered: hover, keyCode: key.keyCode, isComposing: key.composing,
              reachedDocument: key.reachedDocument, focused: menuAfter.focused,
              menuVisible: menuAfter.menuVisible, moreExpanded: menuAfter.moreExpanded,
              moreFocused: menuAfter.moreFocused, moreVisible: menuAfter.moreVisible,
              rowHovered: menuAfter.rowHovered,
            }));
            assert.equal(menuAfter.menuVisible, fixed, "document menu close vs suppression");
            assert.equal(menuAfter.moreExpanded, fixed);
            assert.equal(menuAfter.rowHovered, hover);
            if (fixed) {
              assert.equal(menuAfter.focused, true);
              assert.equal(menuAfter.moreFocused, false);
            }
            if (hover) {
              assert.equal(menuAfter.moreVisible, true, "real hover keeps ⋯ eligible after menu close");
              assert.equal(menuAfter.focused, fixed);
              assert.equal(menuAfter.moreFocused, !fixed);
            } else if (!fixed && !menuAfter.moreVisible) {
              // Chromium cannot move focus to an element hidden by stock CSS.
              assert.equal(menuAfter.moreFocused, false);
            }
            assert.ok(menuAfter.connected && menuAfter.expanded && menuAfter.value.startsWith("alpha"));
            assert.equal(menuAfter.visibleRows, 1);
            menuCompositionStatus = fixed ? "observed-candidate-menu-and-filter-focus-preserved" :
              hover ? "observed-baseline-document-closed-menu-and-refocused-visible-row" :
                "observed-baseline-document-closed-menu-focus-recorded";
          }
        }
      }
      menuAfter ??= await withMenu.snap();
      safeSynthetic(menuAfter);
      await withMenu.page.evaluate(({ role, status }) => {
        const label = document.createElement("pre");
        label.textContent = role + "\n" + status + "\nsynthetic sidebar and row menu only";
        label.style.cssText = "position:fixed;left:8px;bottom:6px;z-index:100000;color:#151515;background:white;";
        document.body.append(label);
      }, { role: pinned.role, status: menuCompositionStatus });
      await withMenu.page.screenshot({
        path: path.join(out, "sidebar-row-menu-" + (hover ? "hover-" : "") + "ime-" + pinned.role + ".png"),
        animations: "disabled",
      });
    } finally {
      await menuCdp.detach();
      await withMenu.context.close();
    }
    return { status: menuCompositionStatus, before: menuBefore, after: menuAfter };
  }

  const noHover = await runReachableMenuCase(false);
  const hovered = await runReachableMenuCase(true);

  assert.ok(ordinaryReceipt.notLiveShell && imeReceipt.notLiveShell);
  safeSynthetic(ordinaryReceipt);
  safeSynthetic(imeReceipt);
  assert.equal(ordinaryReceipt.forbiddenApis, 0);
  assert.equal(imeReceipt.forbiddenApis, 0);
  assert.deepEqual(noBackend, []);
  assert.deepEqual(pageErrors, []);
  const result = {
    appSHA, componentSHA, helperSHA, role: pinned.role, chromium: browser.version(),
    passiveSyntheticRowsOnly: true, noRealTransport: true,
    ordinary: ordinaryReceipt, compositionStatus, composition: imeReceipt,
    rowMenuOrdinary: menuOrdinaryReceipt, rowMenuCompositionStatus: noHover.status,
    rowMenuCompositionBefore: noHover.before ?? null, rowMenuComposition: noHover.after,
    browserRowMenuCompositionEscapeWitnessed: noHover.status.startsWith("observed-"),
    rowMenuHoverCompositionStatus: hovered.status, rowMenuHoverCompositionBefore: hovered.before ?? null,
    rowMenuHoverComposition: hovered.after,
    browserRowMenuHoverCompositionEscapeWitnessed: hovered.status.startsWith("observed-"),
    pairGate: "native-browser row-menu claim requires trusted witness on both exact app heads",
    browserCompositionEscapeWitnessed: compositionStatus.startsWith("observed-"),
    nativeOperatingSystemImeCertified: false,
  };
  const payload = JSON.stringify(result) + "\n";
  await writeFile(path.join(out, "sidebar-filter-ime-" + pinned.role + ".json"), payload);
  console.log("K8_SIDEBAR_IME_ESCAPE_RECEIPT_SHA256=" + sha(payload));
  console.log(payload.trim());
  await ordinary.context.close();
  await comp.context.close();
} finally {
  try {
    await browser?.close();
  } finally {
    await server.close();
  }
}
