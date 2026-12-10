// Run with: node --import tsx tools/pr-shots/k6-party-entry.mjs --out shots
// K6: laolao-party-entry.js wired into cle-core — the 派对空间 launcher
// (lib/entry-routes, #150) is mounted in the collapsed workspace rail by
// pages/chat/workspace-rail-entries.ts, before 灵感圆桌 like the legacy
// head fragment order.
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-party-entry.js
// is answered with an empty 200 (it has no .css; its style lived in the JS) so
// the shot shows only what the native code draws. The route is installed in
// `prepare`, before the first navigation.
//
// Remount check (every width / theme, after the first assertions): the rail's
// own collapse toggle is fired twice, collapsed → expanded → collapsed. Each
// toggle swaps the `<aside>` template in chat-session-workspace.ts, so its ref
// runs scheduleWorkspaceRailEntriesSync again and both entries have to be
// mounted into the new rail. After each swap both entries must be there, one
// each and party before roundtable; a missing entry fails the run, it is never
// skipped.
//
// 跨 Metre 重挂（离开 Metre 再回来）现在实跑，任何一步不成立都抛错，没有 skip：
//   - 本单 `scenario.methodResponses` 给 `sessions.list` 按 `agentId` 分别回
//     `agent:metre:main` 与 `agent:main:main` 两条真实形状的行（字段照
//     control-ui-e2e.ts:409-423 的 sessionRow，信封照 :567-578），再留一条空 match
//     兜底；共享 mock 一行未改。
//   - `pinkie.guard.metreStatus` 在本单 mock 回明确的正常未锁状态
//     `{ locked: false, required: false, unlocked: true }`（同 k6-metre-chat.mjs:94），
//     真实锁判断原样保留。
//   - 走真实模式菜单：先点 `.laolao-mode-switcher` 触发器，再点菜单里的 `[data-mode]`
//     选项；session（URL `?session=`）与 mode（`data-laolao-mode`）分开等。
//   - 切前后必须是同一 document（window 上的 document 引用 + performance.timeOrigin
//     双证）：destination 12s 未就绪时 legacy :616-632 会 `location.assign` 整页重载，
//     那条路径不算重挂，这里直接抛错。
// 本文件不声明跨 Metre 重挂「已验证」：结论以 pr-shots run 的日志为准。
//
// 诊断（本轮新增，只改本文件，共享 mock 与 lib.mjs 一行未动）：pr-shots 不转发页面
// console（lib.mjs 全文没有 page.on("console") / page.on("pageerror")），所以这里自己挂：
//   - `page.on("console")` 转发 error 级与含 `mode switch failed` 的行，`page.on("pageerror")`
//     转发未捕获异常；页面里另包一层 console.error，把被主切换器 :769-770 吞掉的 Error 的
//     stack 存进 window["__k6ConsoleErrors"]（message.text() 只会给 JSHandle@error）。
//   - 切换前注册 laolao:mode-transition-start / laolao:mode-session-handoff /
//     laolao:modechange / laolao:mode-transition-finished 四个探针到 window["__k6ModeEvents"]。
//   - 点击后立刻做一次中途 overlay 探针（`.laolao-mode-transition, .pk-metre-transition`
//     计数 > 0，3s 超时），用来区分「抛错后被 finally 清掉」与「根本没建 overlay 就挂住」。
//   - 点击前做只读形状自检（descriptor / keys / typeof），不调用 leave()。
//   - 失败时 describeModeState + __k6ModeEvents + 形状自检 + 页面 console.error 一起打印。
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-party-entry\.js(?:\?|$)/;
const blocked = new Set();

const COLLAPSED_RAIL = ".chat-workspace-rail--collapsed";
const EXPANDED_RAIL = ".chat-workspace-rail:not(.chat-workspace-rail--collapsed)";
const RAIL_TOGGLE = "button.chat-workspace-rail__collapse-toggle";

const MODE_TRIGGER = ".laolao-mode-switcher";
const MODE_OPTION = ".laolao-mode-menu__option";
const CHAT_SESSION = "agent:main:main";
const METRE_SESSION = "agent:metre:main";
const SHOT_NOW = Date.now();

/** One `sessions.list` row, field for field like control-ui-e2e.ts:409-423. */
function sessionRow(key) {
  return {
    contextTokens: null,
    displayName: "Main",
    hasActiveRun: false,
    key,
    kind: "direct",
    label: "Main",
    model: "gpt-5.5",
    modelProvider: "openai",
    status: "done",
    totalTokens: 0,
    updatedAt: SHOT_NOW,
  };
}

/** The `sessions.list` envelope, shaped like control-ui-e2e.ts:567-578. */
function sessionsList(key) {
  return {
    count: 1,
    defaults: {
      contextTokens: null,
      model: "gpt-5.5",
      modelProvider: "openai",
    },
    path: "",
    sessions: [sessionRow(key)],
    ts: SHOT_NOW,
  };
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: CHAT_SESSION,
  methodResponses: {
    // 本单 mock：明确的正常未锁状态；真实锁判断（取会话前那一段）不动。
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    // 模式路由按 agentId 取会话（mode-switcher-catalog.ts:309-313）：
    // metre → agent:metre:main，main → agent:main:main；空 match 兜底 = 共享默认那一行。
    "sessions.list": {
      cases: [
        { match: { agentId: "metre" }, response: sessionsList(METRE_SESSION) },
        { match: { agentId: "main" }, response: sessionsList(CHAT_SESSION) },
        { match: {}, response: sessionsList(CHAT_SESSION) },
      ],
    },
  },
};

/**
 * pr-shots 不转发页面 console（lib.mjs 没有 page.on("console") / page.on("pageerror")），
 * 这里自己挂：error 级与含 `mode switch failed` 的行走 page.on("console")，未捕获异常走
 * page.on("pageerror")；另外在页面里包一层 console.error，把被主切换器 :769-770 吞掉的
 * Error 的 stack 存进 window["__k6ConsoleErrors"]。
 */
async function installDiagnostics(page) {
  await page.addInitScript(() => {
    const original = console.error;
    window["__k6ConsoleErrors"] = [];
    console.error = (...args) => {
      const error = args.find((arg) => arg instanceof Error);
      window["__k6ConsoleErrors"].push({
        text: args
          .map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg)))
          .join(" "),
        stack: error?.stack ?? null,
      });
      original.apply(console, args);
    };
  });
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() !== "error" && !text.includes("mode switch failed")) {
      return;
    }
    const at = message.location() ?? {};
    console.log(
      `k6-party-entry [page ${message.type()}] ${text} @ ${at.url}:${at.lineNumber}:${at.columnNumber}`,
    );
  });
  page.on("pageerror", (error) => {
    console.log(`k6-party-entry [pageerror] ${error?.stack ?? error?.message ?? String(error)}`);
  });
}

/** 页面里记下的模式事件序列（切换前注册，回程点击之前就已经在位）。 */
async function readModeEvents(page) {
  return page.evaluate(() =>
    Array.isArray(window["__k6ModeEvents"]) ? window["__k6ModeEvents"] : null,
  );
}

/** 只读形状自检：descriptor / keys / typeof，不调用 leave() 也不调用 play()。 */
async function readGlobalShapes(page) {
  return page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "PinkieMetreTransition");
    const metre = window["PinkieMetreTransition"];
    const fx = window["PinkieModeTransitionFx"];
    const motion = window["PinkieMotion"];
    const keys = (value) =>
      value && (typeof value === "object" || typeof value === "function")
        ? Object.keys(value)
        : null;
    return {
      metreDescriptor: descriptor
        ? {
            hasGetter: typeof descriptor.get === "function",
            hasValue: "value" in descriptor,
            configurable: descriptor.configurable === true,
            enumerable: descriptor.enumerable === true,
            writable: descriptor.writable === true,
          }
        : null,
      metreType: typeof metre,
      metreKeys: keys(metre),
      metreLeave: typeof metre?.leave,
      metreRelease: typeof metre?.release,
      fxType: typeof fx,
      fxKeys: keys(fx),
      fxPlay: typeof fx?.play,
      motionType: typeof motion,
      motionKeys: keys(motion),
      motionProgress: typeof motion?.progress,
      reduceMotionAttr: document.documentElement.getAttribute("data-pinkie-reduce-motion"),
      prefersReducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    };
  });
}

async function waitForPartyImage(page) {
  await page
    .waitForFunction(
      () => {
        const img = document.querySelector("#pinkie-party-entry img");
        return img instanceof HTMLImageElement && img.complete;
      },
      null,
      { timeout: 10_000 },
    )
    .catch(() => {});
}

/** Snapshot of both native entries. Absent targets stay 0 / false, never "ok". */
async function readEntries(page) {
  return page.evaluate(() => {
    const entries = document.querySelectorAll("#pinkie-party-entry");
    const roundtables = document.querySelectorAll("#pinkie-roundtable-entry");
    const node = entries[0] ?? null;
    const roundtable = roundtables[0] ?? null;
    const img = node?.querySelector("img");
    return {
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      count: entries.length,
      roundtableCount: roundtables.length,
      // A missing roundtable link is a failure, not a pass: this stays false
      // unless both links share one parent and party comes first in it.
      beforeRoundtable: Boolean(
        node &&
        roundtable &&
        node.parentElement === roundtable.parentElement &&
        node.compareDocumentPosition(roundtable) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
      inRail: Boolean(node?.parentElement?.matches(".chat-workspace-rail")),
      railCollapsed: Boolean(
        node?.parentElement?.classList.contains("chat-workspace-rail--collapsed"),
      ),
      href: node?.getAttribute("href") ?? null,
      label: node?.querySelector("span")?.textContent ?? null,
      title: node?.getAttribute("title") ?? null,
      aria: node?.getAttribute("aria-label") ?? null,
      img: img?.getAttribute("src") ?? null,
      imgLoaded: Boolean(img && img.naturalWidth > 0),
      nativeStyle: Boolean(document.getElementById("pinkie-party-entry-style")),
    };
  });
}

function assertEntries(report, stage, width, theme) {
  if (report.count !== 1) {
    throw new Error(`${stage}: expected one party entry, found ${report.count}`);
  }
  if (report.roundtableCount !== 1) {
    throw new Error(`${stage}: expected one roundtable entry, found ${report.roundtableCount}`);
  }
  if (!report.inRail) {
    throw new Error(`${stage}: party entry is not a direct child of the workspace rail`);
  }
  if (!report.beforeRoundtable) {
    throw new Error(`${stage}: party entry is not before the roundtable entry`);
  }
  if (
    report.label !== "派对空间" ||
    report.aria !== "进入派对空间" ||
    report.title !== "进入碧琪的派对空间"
  ) {
    throw new Error(
      `${stage}: unexpected entry text ${report.label} / ${report.aria} / ${report.title}`,
    );
  }
  if (report.href !== "http://127.0.0.1:18889/") {
    throw new Error(`${stage}: href is ${report.href}`);
  }
  if (!report.nativeStyle) {
    throw new Error(`${stage}: native party entry style was not injected`);
  }
  if (!report.imgLoaded) {
    console.warn(`k6-party-entry ${stage} ${width}-${theme}: ${report.img} did not load`);
  }
}

/**
 * Rail re-render through the product's own control: the collapse toggle swaps
 * the `<aside>` template, so the ref in chat-session-workspace.ts schedules
 * another sync and both entries must be mounted into the new rail. A missing
 * toggle or a missing entry times out and fails the run.
 */
async function expandRail(page) {
  const toggle = page.locator(`${COLLAPSED_RAIL} ${RAIL_TOGGLE}`).first();
  await toggle.waitFor({ state: "attached", timeout: 15_000 });
  await toggle.dispatchEvent("click");
  await page
    .locator(`${EXPANDED_RAIL} > #pinkie-party-entry`)
    .first()
    .waitFor({ state: "attached", timeout: 15_000 });
  await page
    .locator(`${EXPANDED_RAIL} > #pinkie-roundtable-entry`)
    .first()
    .waitFor({ state: "attached", timeout: 15_000 });
}

async function collapseRail(page) {
  const toggle = page.locator(`${EXPANDED_RAIL} ${RAIL_TOGGLE}`).first();
  await toggle.waitFor({ state: "attached", timeout: 15_000 });
  await toggle.dispatchEvent("click");
  await page
    .locator(`${COLLAPSED_RAIL} > #pinkie-party-entry`)
    .first()
    .waitFor({ state: "attached", timeout: 15_000 });
  await page
    .locator(`${COLLAPSED_RAIL} > #pinkie-roundtable-entry`)
    .first()
    .waitFor({ state: "attached", timeout: 15_000 });
}

/** The legacy script must still be answered by the empty route after the remount. */
async function probeLegacyBlocked(page) {
  const probe = await page.evaluate(async () => {
    const response = await fetch("/laolao-party-entry.js?remount-probe=1", {
      cache: "no-store",
    });
    return { status: response.status, bytes: (await response.text()).length };
  });
  if (probe.status !== 200 || probe.bytes !== 0) {
    throw new Error(
      `legacy laolao-party-entry.js is no longer intercepted: ${JSON.stringify(probe)}`,
    );
  }
  return probe;
}

/** Open the product's own mode menu (the options only exist while it is open). */
async function openModeMenu(page) {
  const trigger = page.locator(MODE_TRIGGER).first();
  await trigger.waitFor({ state: "attached", timeout: 30_000 });
  await trigger.waitFor({ state: "visible", timeout: 30_000 });
  const inView = () =>
    trigger.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 && rect.right <= window.innerWidth;
    });
  if (!(await inView())) {
    // 820 档侧栏是抽屉：触发器有尺寸但在视口外，先拉开抽屉（k6-mode-menu-fx.mjs 同款）。
    await page.locator(".topbar-nav-toggle").first().click();
    await page.waitForFunction(
      () => {
        const rect = document.querySelector(".laolao-mode-switcher")?.getBoundingClientRect();
        return Boolean(rect && rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth);
      },
      null,
      { timeout: 15_000 },
    );
  }
  await trigger.click();
}

async function describeModeState(page) {
  return page.evaluate(() => ({
    url: window.location.href,
    mode: document.documentElement.getAttribute("data-laolao-mode"),
    pending: document.documentElement.getAttribute("data-laolao-mode-pending"),
    triggers: document.querySelectorAll(".laolao-mode-switcher").length,
    options: document.querySelectorAll(".laolao-mode-menu__option").length,
    overlays: document.querySelectorAll(".laolao-mode-transition, .pk-metre-transition").length,
    finished: Array.isArray(window["__k6ModeFinished"]) ? window["__k6ModeFinished"] : null,
    text: (document.body?.textContent ?? "").slice(0, 200),
  }));
}

/**
 * Real menu → real option → the product's own routing. Session (URL
 * `?session=`) and mode (`data-laolao-mode`) are waited for separately; the
 * switcher's own finished event is only the "safe to click again" gate.
 *
 * 本轮诊断：点击前做只读形状自检，点击后立刻做中途 overlay 探针，失败时把
 * describeModeState + __k6ModeEvents + 形状自检 + 页面 console.error 一起打印。
 */
async function switchModeThroughMenu(page, modeId, sessionKey, width, theme) {
  await openModeMenu(page);
  const option = page.locator(`${MODE_OPTION}[data-mode="${modeId}"]`).first();
  await option.waitFor({ state: "visible", timeout: 15_000 });
  const shapes = await readGlobalShapes(page);
  console.log(`k6-party-entry ${modeId} ${width}-${theme}: 形状自检 ${JSON.stringify(shapes)}`);
  await option.click();
  const overlayProbe = await page
    .waitForFunction(
      () => document.querySelectorAll(".laolao-mode-transition, .pk-metre-transition").length > 0,
      null,
      { timeout: 3_000 },
    )
    .then(() => true)
    .catch(() => false);
  console.log(
    `k6-party-entry ${modeId} ${width}-${theme}: 中途 overlay 探针 ${overlayProbe ? "命中" : "未命中"}`,
  );
  try {
    await page.waitForFunction(
      (expected) => new URLSearchParams(window.location.search).get("session") === expected,
      sessionKey,
      { timeout: 30_000 },
    );
    await page.waitForFunction(
      (expected) => document.documentElement.getAttribute("data-laolao-mode") === expected,
      modeId,
      { timeout: 30_000 },
    );
    await page.waitForFunction(
      (expected) =>
        Array.isArray(window["__k6ModeFinished"]) && window["__k6ModeFinished"].includes(expected),
      modeId,
      { timeout: 30_000 },
    );
  } catch (error) {
    const state = await describeModeState(page);
    const events = await readModeEvents(page);
    const consoleErrors = await page.evaluate(() => window["__k6ConsoleErrors"] ?? null);
    console.log(`k6-party-entry ${modeId} ${width}-${theme}: 切换未成立 ${JSON.stringify(state)}`);
    console.log(`k6-party-entry ${modeId} ${width}-${theme}: 事件序列 ${JSON.stringify(events)}`);
    console.log(`k6-party-entry ${modeId} ${width}-${theme}: 形状自检 ${JSON.stringify(shapes)}`);
    console.log(
      `k6-party-entry ${modeId} ${width}-${theme}: 页面 console.error ${JSON.stringify(consoleErrors)}`,
    );
    throw error;
  }
  console.log(
    `k6-party-entry ${modeId} ${width}-${theme}: 切换成立 事件序列 ${JSON.stringify(
      await readModeEvents(page),
    )}`,
  );
}

/** Same document + old node detached + the entry that came back is a new node. */
async function readDocumentIdentity(page) {
  return page.evaluate(() => {
    const previous = window["__k6PartyEntry"] ?? null;
    const node = document.querySelector("#pinkie-party-entry");
    return {
      sameDocument: window["__k6PartyDocument"] === document,
      sameTimeOrigin: window["__k6PartyTimeOrigin"] === performance.timeOrigin,
      oldEntryConnected: previous ? previous.isConnected : null,
      newEntryNode: Boolean(node) && node !== previous,
    };
  });
}

function assertSameDocument(identity, stage, width, theme) {
  if (!identity.sameDocument || !identity.sameTimeOrigin) {
    throw new Error(
      `${stage} ${width}-${theme}: 整页重载了（document 引用 ${identity.sameDocument} / timeOrigin ${identity.sameTimeOrigin}），这不是重挂`,
    );
  }
}

function assertCrossMetre(identity, stage, width, theme) {
  if (identity.oldEntryConnected !== false) {
    throw new Error(
      `${stage} ${width}-${theme}: 旧入口没有脱离 DOM（isConnected=${identity.oldEntryConnected}），没有发生重挂`,
    );
  }
  if (!identity.newEntryNode) {
    throw new Error(`${stage} ${width}-${theme}: 回来的不是新节点`);
  }
}

await captureShots({
  name: "k6-party-entry",
  route: "chat",
  widths: [1440, 820],
  scenario,
  async prepare({ page }) {
    await installDiagnostics(page);
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
    });
  },
  async setup({ page, width, theme }) {
    const link = page.locator(`${COLLAPSED_RAIL} > #pinkie-party-entry`);
    await link.waitFor({ state: "visible", timeout: 30_000 });
    await waitForPartyImage(page);

    const report = await readEntries(page);
    console.log(`k6-party-entry initial ${width}-${theme}: ${JSON.stringify(report)}`);
    assertEntries(report, "initial", width, theme);

    // Remount: collapsed → expanded → collapsed through the rail's own toggle.
    await expandRail(page);
    const expanded = await readEntries(page);
    console.log(`k6-party-entry remount-expanded ${width}-${theme}: ${JSON.stringify(expanded)}`);
    assertEntries(expanded, "remount-expanded", width, theme);

    await collapseRail(page);
    await waitForPartyImage(page);
    const remounted = await readEntries(page);
    const legacy = await probeLegacyBlocked(page);
    console.log(
      `k6-party-entry remount ${width}-${theme}: ${JSON.stringify({ ...remounted, legacy })}`,
    );
    assertEntries(remounted, "remount", width, theme);

    // 跨 Metre：chat → Metre → chat，全程必须是同一个 document。
    await page.evaluate(() => {
      window["__k6ModeEvents"] = [];
      for (const type of [
        "laolao:mode-transition-start",
        "laolao:mode-session-handoff",
        "laolao:modechange",
        "laolao:mode-transition-finished",
      ]) {
        window.addEventListener(type, (event) => {
          window["__k6ModeEvents"].push({
            type,
            mode: event?.detail?.mode ?? null,
            sessionKey: event?.detail?.sessionKey ?? null,
            fromSessionKey: event?.detail?.fromSessionKey ?? null,
          });
        });
      }
      window["__k6ModeFinished"] = [];
      window.addEventListener("laolao:mode-transition-finished", (event) => {
        window["__k6ModeFinished"].push(event?.detail?.mode ?? null);
      });
      window["__k6PartyDocument"] = document;
      window["__k6PartyTimeOrigin"] = performance.timeOrigin;
      window["__k6PartyEntry"] = document.querySelector("#pinkie-party-entry");
    });
    if (!(await page.evaluate(() => Boolean(window["__k6PartyEntry"])))) {
      throw new Error("cross-metre: 切换前没有可追踪的派对入口");
    }

    await switchModeThroughMenu(page, "metre", METRE_SESSION, width, theme);
    const inMetre = await readDocumentIdentity(page);
    console.log(`k6-party-entry metre ${width}-${theme}: ${JSON.stringify(inMetre)}`);
    assertSameDocument(inMetre, "metre", width, theme);

    await switchModeThroughMenu(page, "chat", CHAT_SESSION, width, theme);
    await page
      .locator(".chat-workspace-rail")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    await page
      .locator("#pinkie-party-entry")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    await page
      .locator("#pinkie-roundtable-entry")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 });
    await waitForPartyImage(page);

    const identity = await readDocumentIdentity(page);
    const crossMetre = await readEntries(page);
    const legacyAfter = await probeLegacyBlocked(page);
    console.log(
      `k6-party-entry cross-metre ${width}-${theme}: ${JSON.stringify({
        ...crossMetre,
        ...identity,
        legacy: legacyAfter,
      })}`,
    );
    assertEntries(crossMetre, "cross-metre", width, theme);
    assertSameDocument(identity, "cross-metre", width, theme);
    assertCrossMetre(identity, "cross-metre", width, theme);

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-party-entry: laolao-party-entry.js was never requested");
    } else {
      console.log(`k6-party-entry: blocked ${[...blocked].join(", ")}`);
    }
  },
});
