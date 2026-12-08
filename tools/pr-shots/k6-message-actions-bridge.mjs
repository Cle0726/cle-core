// Run with: node --import tsx tools/pr-shots/k6-message-actions-bridge.mjs --out shots
// K6-6: native window.__pinkieMessageActions compat bridge
// (ui/src/pages/chat/message-actions-bridge.ts, booted from main.ts).
//
// Three passes over the installed Pinkie bundle:
//
// 1. k6-message-actions-bridge (1440 / 820 x day / night): the legacy injection
//    laolao-message-actions.js / .css is answered with an empty 200 (coordinator rule
//    12-07 17:32), so the bridge on the page can only be the native one. The shot proves
//    it is live: the property must be the native non-configurable frozen object, carry
//    the five legacy members, and historyItem must resolve the last assistant bubble to
//    its history entry, the call laolao-chat-usage / -metre-cite / -metre-files /
//    -metre-preview / -artifacts / -session-tools make.
//
// 2. k6-message-actions-bridge-legacy (1440 day): nothing blocked, the page as Pinkie
//    serves it. There the head fragment's `<script defer>` sits before the entry module
//    in the same deferred queue (run 48048105583: legacy at 12, module at 27), so the
//    legacy file runs first and the native boot finds the slot taken. Asserts the legacy
//    script is a defer script, that the property is the legacy one (a plain assignment,
//    so configurable) and works, and that the action row still renders.
//
// 3. k6-message-actions-bridge-legacy-late (1440 day): the same page with the legacy
//    `<script defer>` moved right after the entry module, the order cle-core#675 review
//    (kx3) worried about: main.ts runs first with readyState already "interactive". The
//    native boot must wait for DOMContentLoaded and leave the legacy object alone,
//    otherwise the legacy guard `if (window.__pinkieMessageActions) return;` switches the
//    whole injection off. Asserts the module now precedes the legacy script, then the
//    same as pass 2. The boot of 82d54b9b fails this pass.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-message-actions\.(?:js|css)(?:\?|$)/;
const LEGACY_SRC = /\/laolao-message-actions\.js(?:\?|$)/;
const now = Date.now();
const sessionKey = "agent:main:main";
const QUESTION = "帮我把这段话改得口语一点。";
const ANSWER = "好呀，改成这样：「我们周五见，到时候再细聊。」";
const KEYS = "failureSay,historyItem,paint,plainText,reloadHistory";

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: QUESTION }],
      timestamp: now - 60_000,
      __openclaw: { id: "entry-user-1" },
    },
    {
      role: "assistant",
      content: [{ type: "text", text: ANSWER }],
      stopReason: "stop",
      timestamp: now - 50_000,
      __openclaw: { id: "entry-answer-1" },
    },
  ],
};

async function waitForReply(page) {
  await page.getByText(ANSWER, { exact: true }).first().waitFor({ timeout: 30_000 });
  await page
    .locator(".chat-group.assistant .chat-bubble[data-message-id]")
    .last()
    .waitFor({ state: "visible", timeout: 30_000 });
  // DOMContentLoaded has fired by now, so the boot has made its decision.
  await page.waitForFunction(() => document.readyState !== "loading");
}

async function probeBridge(page) {
  return page.evaluate((legacySource) => {
    const key = "__pinkieMessageActions";
    const descriptor = Object.getOwnPropertyDescriptor(window, key);
    const bridge = descriptor?.value;
    const bubble = [
      ...document.querySelectorAll(".chat-group.assistant .chat-bubble[data-message-id]"),
    ].at(-1);
    const pane = bubble?.closest("openclaw-chat-pane");
    const history = pane?.state?.chatMessages;
    const item = bridge?.historyItem?.(bubble?.dataset.messageId, history);
    const scripts = [...document.querySelectorAll("script[src]")];
    const legacyPattern = new RegExp(legacySource);
    const moduleAt = scripts.findIndex((node) => node.type === "module");
    const legacyAt = scripts.findIndex((node) => legacyPattern.test(node.src));
    return {
      present: Boolean(bridge),
      native: descriptor?.configurable === false && Object.isFrozen(bridge),
      legacy: descriptor?.configurable === true && Object.isFrozen(bridge),
      keys: bridge ? Object.keys(bridge).toSorted().join(",") : "",
      entry: item?.["__openclaw"]?.id ?? null,
      moduleAt,
      legacyAt,
      legacyDefer: legacyAt >= 0 ? scripts[legacyAt].defer : null,
    };
  }, LEGACY_SRC.source);
}

// Opacity 1 is not enough: run 48076700331 passed it with empty buttons, because
// the icons were `html` templates inside <svg> (HTML-namespace <path>, never
// painted). Require every button to hold an SVG shape with a non-empty box.
async function assertIconsPainted(page) {
  const bad = await page.evaluate(() => {
    const rows = document.querySelectorAll(".pinkie-msg-row--assistant");
    const last = rows[rows.length - 1];
    return [...(last?.querySelectorAll(".pinkie-msg-btn") ?? [])]
      .filter((button) => {
        const shapes = [...button.querySelectorAll("svg > *")];
        return (
          !shapes.length ||
          !shapes.every((shape) => shape instanceof SVGGraphicsElement && shape.getBBox().width > 0)
        );
      })
      .map((button) => button.getAttribute("aria-label"));
  });
  if (bad.length) {
    throw new Error(`assistant action icons not painted: ${bad.join(", ")}`);
  }
}

// The row is opacity 0 until `.chat-group:hover` (message-actions.css), and
// Playwright's "visible" state ignores opacity, so a green run could shoot an
// invisible row (run 48062906016: native shots showed only delete / expand).
// Hover after the splash is gone, then require the computed opacity to reach 1;
// if a re-render dropped the hover (headless Chromium does not re-hit-test
// without a mouse move), move away and back once, then fail with what is under
// the pointer.
async function showActionRow(page) {
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  const group = page.locator(".chat-group.assistant").last();
  const row = page.locator(".pinkie-msg-row--assistant").last();
  const shown = async () => {
    await group.hover();
    await row.waitFor({ state: "visible", timeout: 30_000 });
    return page
      .waitForFunction(
        () => {
          const rows = document.querySelectorAll(".pinkie-msg-row--assistant");
          const last = rows[rows.length - 1];
          return Boolean(last) && getComputedStyle(last).opacity === "1";
        },
        undefined,
        { timeout: 5_000 },
      )
      .then(
        () => true,
        () => false,
      );
  };
  if (await shown()) {
    return assertIconsPainted(page);
  }
  console.log("[action-row] hover lost after first hover; moving the pointer away and back");
  await page.mouse.move(0, 0);
  if (await shown()) {
    return assertIconsPainted(page);
  }
  const box = await group.boundingBox();
  const state = await page.evaluate(
    ({ x, y }) => {
      const rows = document.querySelectorAll(".pinkie-msg-row--assistant");
      const last = rows[rows.length - 1];
      const groups = document.querySelectorAll(".chat-group.assistant");
      const hit = document.elementFromPoint(x, y);
      return {
        rowOpacity: last ? getComputedStyle(last).opacity : null,
        groupHovered: groups[groups.length - 1]?.matches(":hover") ?? null,
        hit: hit ? `${hit.tagName.toLowerCase()}.${[...hit.classList].join(".")}` : null,
      };
    },
    { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 },
  );
  throw new Error(`assistant action row stayed transparent after hover: ${JSON.stringify(state)}`);
}

// 1. Legacy injection blocked: the native bridge is the one on the page.
await captureShots({
  name: "k6-message-actions-bridge",
  route: "chat",
  scenario,
  widths: [1440, 820],
  async prepare({ page }) {
    await page.route(BLOCKED, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page }) {
    await waitForReply(page);
    const probe = await probeBridge(page);
    if (!probe.present || !probe.native) {
      throw new Error(`native __pinkieMessageActions not installed: ${JSON.stringify(probe)}`);
    }
    if (probe.keys !== KEYS) {
      throw new Error(`bridge shape differs from the injection: ${probe.keys}`);
    }
    if (probe.entry !== "entry-answer-1") {
      throw new Error(`historyItem did not resolve the last reply: ${JSON.stringify(probe)}`);
    }
    await showActionRow(page);
  },
});

function assertLegacyOwns(probe) {
  if (probe.legacyAt < 0 || !probe.legacyDefer) {
    throw new Error(
      `legacy laolao-message-actions.js is not a defer script on the page: ${JSON.stringify(probe)}`,
    );
  }
  if (!probe.present || !probe.legacy) {
    throw new Error(
      `legacy __pinkieMessageActions was displaced by the native bridge: ${JSON.stringify(probe)}`,
    );
  }
  if (probe.keys !== KEYS || probe.entry !== "entry-answer-1") {
    throw new Error(`legacy bridge not working: ${JSON.stringify(probe)}`);
  }
}

// 2. Legacy injection loaded as served: the native boot must stand aside.
await captureShots({
  name: "k6-message-actions-bridge-legacy",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async setup({ page }) {
    await waitForReply(page);
    const probe = await probeBridge(page);
    console.log(`[legacy] script order: module at ${probe.moduleAt}, legacy at ${probe.legacyAt}`);
    assertLegacyOwns(probe);
    await showActionRow(page);
  },
});

// 3. Legacy `<script defer>` moved after the entry module: main.ts runs first.
const LEGACY_TAG = /<script\b[^>]*laolao-message-actions\.js[^>]*>\s*<\/script>[ \t]*\n?/;
const MODULE_TAG = /<script\b[^>]*type="module"[^>]*>\s*<\/script>/;
let moved = 0;
await captureShots({
  name: "k6-message-actions-bridge-legacy-late",
  route: "chat",
  scenario,
  widths: [1440],
  themes: ["light"],
  async prepare({ page }) {
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      let html = await response.text();
      const legacyTag = LEGACY_TAG.exec(html)?.[0];
      if (legacyTag) {
        const withoutLegacy = html.replace(legacyTag, "");
        const moduleTag = MODULE_TAG.exec(withoutLegacy)?.[0];
        if (moduleTag) {
          html = withoutLegacy.replace(moduleTag, `${moduleTag}\n${legacyTag.trim()}`);
          moved += 1;
        }
      }
      const headers = { ...response.headers() };
      delete headers["content-length"];
      delete headers["content-encoding"];
      await route.fulfill({ status: response.status(), headers, body: html });
    });
  },
  async setup({ page }) {
    await waitForReply(page);
    const probe = await probeBridge(page);
    if (moved < 1 || probe.moduleAt < 0 || probe.moduleAt > probe.legacyAt) {
      throw new Error(
        `legacy script not moved after the entry module (moved ${moved}): ${JSON.stringify(probe)}`,
      );
    }
    assertLegacyOwns(probe);
    await showActionRow(page);
  },
});
