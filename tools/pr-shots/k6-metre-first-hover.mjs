// #503 + #498 combined one-edge smoke. Run against the exact legacy parent
// and the exact combined source, with the same fixture from the workflow ref.
// No retry, direct mark/decorate call, synthetic input edge, or layout override.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { captureShots } from "./lib.mjs";

const sourceBoots = ["829-metre-list.ts", "894-metre-peek.ts"].map((file) =>
  existsSync(new URL("../../ui/src/boot/" + file, import.meta.url)),
);
assert.equal(sourceBoots[0], sourceBoots[1], "mixed #498/#503 source; select an exact comparison pair");
const combined = sourceBoots.every(Boolean);
const variant = combined ? "combined" : "legacy-baseline";
assert.equal(process.env.SHOTS_MODE || "pinkie", "pinkie", "use the real Pinkie product bundle");

const legacyAssets = ["laolao-metre-list.js", "laolao-metre-peek.js", "laolao-metre-peek.css"];
const legacyRoute = /\/laolao-metre-(?:list\.js|peek\.(?:js|css))(?:[?#]|$)/;
const SEED = "agent:metre:dashboard:current";
const TARGET = "agent:metre:dashboard:first-hover";
const LATE_TITLE = "首悬停：会话新标题";
const LATE_PREVIEW = "已经收到延迟列表，此处必须是新预览。";
const ANSWER = "会话列表首悬停检查已就绪。";
const now = Date.now();
const sessions = [
  [SEED, "当前会话", ANSWER],
  [TARGET, "刷新前会话", "这条是刷新前的预览，不该显示。"],
].map(([key, label, lastMessagePreview]) => ({
  agentId: "metre",
  key,
  label,
  displayName: label,
  lastMessagePreview,
  kind: "direct",
  model: "gpt-5.5",
  modelProvider: "openai",
  hasActiveRun: key === TARGET,
  status: key === TARGET ? "running" : "idle",
  updatedAt: now,
}));

const scenario = {
  activeMode: "metre",
  sessionKey: SEED,
  assistantName: "Pinkie",
  models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
  historyMessages: [
    {
      role: "assistant",
      content: [{ type: "text", text: ANSWER }],
      model: "gpt-5.5",
      provider: "openai",
      stopReason: "stop",
      timestamp: now,
    },
  ],
  methodResponses: {
    "skills.status": { workspaceDir: "/mock/workspace", managedSkillsDir: "/mock/skills", skills: [] },
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    "pinkie.fs.status": {
      root: "/mock/cle-core",
      workspaceRoot: "/mock/workspace",
      name: "cle-core",
      bound: true,
      agentId: "metre",
    },
    "pinkie.fs.list": { entries: [] },
    "sessions.list": {
      count: sessions.length,
      defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: null },
      path: "",
      ts: now,
      sessions,
    },
  },
};

const targetRows = 'aside.sidebar #laolao-session-manager .session-row-host[data-session-key="' +
  TARGET + '"]';
const requests = new WeakMap();

async function prepare({ page }) {
  const seen = new Set();
  requests.set(page, seen);
  await page.route(legacyRoute, (route) => {
    const file = new URL(route.request().url()).pathname.split("/").pop();
    seen.add(file);
    // Leave laolao-session-list.js and shared metre-skin.css entirely alone.
    return combined
      ? route.fulfill({
          status: 200,
          contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
          body: "",
        })
      : route.continue();
  });
  await page.addInitScript(
    ({ selector, label }) => {
      const trace = { entries: 0, firstRow: null };
      window.prShotsFirstMetrePeekTrace = trace;
      document.addEventListener("pointerover", (event) => {
        if (!event.isTrusted || event.pointerType !== "mouse" || !(event.target instanceof Element)) {
          return;
        }
        const row = event.target.closest(selector);
        if (
          row?.querySelector(".sidebar-recent-session__name")?.textContent?.trim() === label &&
          !(event.relatedTarget instanceof Node && row.contains(event.relatedTarget))
        ) {
          trace.entries += 1;
          if (trace.entries === 1) {
            trace.firstRow = row;
          }
        }
      }, true);
    },
    { selector: targetRows, label: LATE_TITLE },
  );
}

async function ready(page, theme) {
  await page.locator('html[data-laolao-mode="metre"][data-theme-mode="' + theme + '"]')
    .waitFor({ state: "attached", timeout: 30_000 });
  await page.getByText(ANSWER, { exact: true }).first().waitFor({ timeout: 30_000 });
  await page.locator("#laolao-splash").waitFor({ state: "hidden", timeout: 30_000 });
  await page.locator(targetRows).first().waitFor({ state: "attached", timeout: 30_000 });
}

// Pinkie's authenticated sidebar binds the socket's send during construction.
// Intercept only the test gateway's request log: MockWebSocket.send appends here
// immediately before it checks its method-only deferral queue.
function waitForSidebarList() {
  const mock = window.openclawControlUiE2eGateway;
  const log = mock.requests;
  const push = log.push;
  const before = log.length;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      delete log.push;
      const observed = log.slice(before).filter((entry) => entry.method === "sessions.list")
        .slice(0, 8).map((entry) => entry.params);
      reject(new Error("fixture: the Metre sidebar did not send its active sessions.list; " +
        "list parameters since refresh: " + JSON.stringify(observed)));
    }, 10_000);
    log.push = function (...entries) {
      const length = push.apply(this, entries);
      const match = entries.find(({ id, method, params }) =>
        id && method === "sessions.list" && params?.agentId === "metre" &&
        params.archived === false && params.includeLastMessage === true && params.limit === 1000);
      if (match) {
        delete log.push;
        window.clearTimeout(timer);
        mock.deferNext(match.method);
        resolve(match.id);
      }
      return length;
    };
    // Real gateway refresh notification, not a synthetic input or hover.
    window.dispatchEvent(new Event("laolao:sessions-changed"));
  });
}

async function releaseDelayedRow(page, gateway) {
  const id = await page.evaluate(waitForSidebarList);
  const request = (await gateway.getRequests("sessions.list")).find((entry) => entry.id === id);
  assert.deepEqual(request?.params, {
    agentId: "metre", archived: false, includeLastMessage: true, limit: 1000,
  }, "fixture: deferral was not consumed by the Metre sidebar sessions.list");
  assert.equal(await page.locator(targetRows).filter({ hasText: LATE_TITLE }).count(), 0);

  const patch = { label: LATE_TITLE, displayName: LATE_TITLE, lastMessagePreview: LATE_PREVIEW };
  const released = await page.evaluate(({ id, key, patch }) => {
    const mock = window.openclawControlUiE2eGateway;
    const proto = window.WebSocket.prototype;
    const deliver = proto.deliver;
    if (typeof deliver !== "function") throw new Error("fixture: mock gateway socket not installed");
    let row = null;
    proto.deliver = function (reply) {
      if (reply.type === "res" && reply.id === id && reply.ok === true) {
        const session = reply.payload?.sessions?.find((entry) => entry.key === key);
        if (session) {
          row = {
            label: session.label, displayName: session.displayName,
            lastMessagePreview: session.lastMessagePreview,
          };
        }
      }
      return deliver.call(this, reply);
    };
    try {
      // One task: change the real mock data, then release the pending reply.
      mock.patchSession(key, patch);
      mock.resolveDeferred("sessions.list");
      return row;
    } finally {
      proto.deliver = deliver;
    }
  }, { id, key: TARGET, patch });
  assert.deepEqual(released, patch, "fixture: release did not reply to the held Metre sidebar request");
  await page.locator(targetRows).filter({ hasText: LATE_TITLE }).first()
    .waitFor({ state: "attached", timeout: 10_000 });
}

// Locator visibility alone does not reject a drawer translated out of the viewport.
function hitPoint({ selector, label }) {
  for (const row of document.querySelectorAll(selector)) {
    const link = row.querySelector(".sidebar-recent-session__link");
    if (!link || row.querySelector(".sidebar-recent-session__name")?.textContent?.trim() !== label) {
      continue;
    }
    const r = link.getBoundingClientRect();
    if (
      r.width <= 0 || r.height <= 0 || r.left < 0 || r.right > innerWidth ||
      r.top < 0 || r.bottom > innerHeight
    ) {
      continue;
    }
    const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    if (link.contains(document.elementFromPoint(p.x, p.y))) {
      return p;
    }
  }
  return null;
}

await captureShots({
  name: "k6-metre-first-hover-" + variant,
  route: "chat",
  widths: [1440, 820],
  scenario,
  prepare,
  async setup({ page, gateway, width, theme }) {
    await ready(page, theme);
    requests.get(page).clear();
    // Already in Metre. Use a full browser reload, not an artificial mode flip.
    await page.reload();
    await ready(page, theme);
    await page.mouse.move(width - 8, page.viewportSize().height - 8);
    await releaseDelayedRow(page, gateway);

    const args = { selector: targetRows, label: LATE_TITLE };
    if (width === 820) {
      const drawer = page.locator(".shell.shell--nav-drawer-open");
      assert.equal(await drawer.count(), 0, "820 fixture must start with sidebar closed");
      assert.equal(await page.evaluate(hitPoint, args), null, "closed drawer must not expose the row");
      const toggle = page.locator("button.topbar-nav-toggle:visible").first();
      await toggle.click();
      await drawer.waitFor({ state: "attached", timeout: 10_000 });
    }
    // Wait only for real geometry, not native decorators/bridge readiness,
    // which could hide a first-hover regression.
    const point = await (await page.waitForFunction(hitPoint, args, { timeout: 10_000 })).jsonValue();
    const card = page.locator("#pk-mpeek");
    assert.equal(await page.evaluate(() => window.prShotsFirstMetrePeekTrace.entries), 0);
    assert.equal(await card.count(), 0, "fixture already entered the preview before its first edge");
    await page.mouse.move(point.x, point.y);
    await card.waitFor({ state: "visible", timeout: 3_000 });
    assert.equal(await card.locator(".pk-mpeek__title").textContent(), LATE_TITLE);
    assert.equal(await card.locator(".pk-mpeek__text").textContent(), LATE_PREVIEW);
    // Same hold as the standalone #503 shot, but never leave/re-enter or retry.
    await page.waitForTimeout(1_200);
    assert.equal(await card.count(), 1);
    assert.ok(await card.isVisible(), "first-hover card closed before capture");
    assert.equal(await card.locator(".pk-mpeek__text").textContent(), LATE_PREVIEW);
    const box = await card.boundingBox();
    assert.ok(
      box && box.x >= 0 && box.y >= 0 &&
        box.x + box.width <= width + 1 && box.y + box.height <= page.viewportSize().height + 1,
      "preview card is outside the viewport",
    );
    assert.equal(
      await page.evaluate(() => window.prShotsFirstMetrePeekTrace.entries),
      1,
      "fixture requires a single trusted entry to the late row",
    );

    const native = await page.evaluate(() => {
      const list = Object.getOwnPropertyDescriptor(window, "PinkieMetreList");
      return {
        list: Boolean(list?.value && !list.writable && !list.configurable),
        peek: typeof window.Pinkie?.metrePeek?.dispose === "function",
        bothPresent: Boolean(window.PinkieMetreList && window.Pinkie?.metrePeek),
      };
    });
    assert.deepEqual(
      native,
      { list: combined, peek: combined, bothPresent: true },
      "mixed or missing legacy/native runtime resources",
    );
    const missing = legacyAssets.filter((file) => !requests.get(page).has(file));
    assert.deepEqual(missing, [], "mixed or missing legacy-resource requests after reload");
    // Prove the status dot and the card belong to the very node that received
    // the first trusted edge, not an identically keyed hidden/detached copy.
    const targetProof = await page.evaluate(({ selector, point: hoverPoint }) => {
      const { entries, firstRow } = window.prShotsFirstMetrePeekTrace;
      const link = firstRow?.querySelector(".sidebar-recent-session__link");
      const cardNode = document.getElementById("pk-mpeek");
      const visible = (el) => {
        const rect = el?.getBoundingClientRect();
        return Boolean(
          el?.isConnected && rect?.width && rect.height && getComputedStyle(el).visibility === "visible",
        );
      };
      return {
        entries,
        originalRow: Boolean(firstRow?.isConnected && firstRow.matches(selector)),
        originalTitle: firstRow?.querySelector(".sidebar-recent-session__name")?.textContent?.trim(),
        pointerHitsOriginalLink: Boolean(
          link?.contains(document.elementFromPoint(hoverPoint.x, hoverPoint.y)),
        ),
        runningDot: visible(firstRow?.querySelector(".pk-ml-dot[data-state=running]")),
        linkDescribesVisibleCard: Boolean(
          cardNode && visible(cardNode) &&
          link?.getAttribute("aria-describedby")?.split(/\s+/u).includes(cardNode.id),
        ),
        cardTitle: cardNode?.querySelector(".pk-mpeek__title")?.textContent,
        cardPreview: cardNode?.querySelector(".pk-mpeek__text")?.textContent,
      };
    }, { selector: targetRows, point });
    assert.deepEqual(
      targetProof,
      {
        entries: 1,
        originalRow: true,
        originalTitle: LATE_TITLE,
        pointerHitsOriginalLink: true,
        runningDot: true,
        linkDescribesVisibleCard: true,
        cardTitle: LATE_TITLE,
        cardPreview: LATE_PREVIEW,
      },
      "the first hovered row, running state dot, and preview card must remain connected to each other",
    );
    console.log("first-hover " + variant + " " + width + " " + theme + ": one trusted entry");
  },
});
