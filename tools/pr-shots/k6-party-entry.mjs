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
// Mode round trip (every width / theme, after the remount check): the real
// legacy menu drives both legs — `button.laolao-mode-switcher`, then
// `.laolao-mode-menu__option[data-mode="metre"]` — and the page has to reach
// `?session=agent:metre:main` with `data-laolao-mode === "metre"` inside the
// document the probe pinned. Both entries captured before the switch must be
// detached, and no entry may be left in the document or inside the rail. The
// way back through `[data-mode="chat"]` has to reach `?session=agent:main:main`
// with `data-laolao-mode === "chat"` and put two brand new nodes — one each,
// party before roundtable — into the rail, which then go through
// assertEntries. Every wait throws on timeout, nothing in this leg is skipped,
// and the screenshot is the Chat state after the way back.
//
// At 820 the only switcher can sit in the off-canvas sidebar, so the real
// pointer reaches it the way a user does: the topbar hamburger opens the nav
// drawer first (`.topbar-nav-toggle` -> `.shell.shell--nav-drawer-open`, ~400ms),
// and a drawer this leg opened is closed again before the final shot.
//
// 重挂的第二条路径（离开 Metre 再回来）在这个 harness 里的实测口径：
//   - 1440-light / 1440-dark：run 48528727626 实测通过（to-metre / back-to-chat /
//     mode-return 三段日志齐全）。
//   - 820-light / 820-dark：run 48528727626 实测只有离屏侧栏里的切换器
//     （box [-306,18,292,38]，真实指针点不到）；本版改为先点顶栏汉堡展开抽屉再点，
//     是否验成以本次 run 的日志为准，这里不预先声明通过。
//   - 抽屉展开后真实点击仍不可达时，脚本直接抛错失败（错误里带全部候选坐标），
//     不跑这一腿、也绝不报通过；腿内的等待同样抛错。
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-party-entry\.js(?:\?|$)/;
const blocked = new Set();

const COLLAPSED_RAIL = ".chat-workspace-rail--collapsed";
const EXPANDED_RAIL = ".chat-workspace-rail:not(.chat-workspace-rail--collapsed)";
const RAIL_TOGGLE = "button.chat-workspace-rail__collapse-toggle";

const MODE_SWITCHER = "button.laolao-mode-switcher";
const NAV_DRAWER_TOGGLE = ".topbar-nav-toggle";
const NAV_DRAWER_OPEN = ".shell.shell--nav-drawer-open";
const CHAT_SESSION = "agent:main:main";
const METRE_SESSION = "agent:metre:main";
const diagnosticsByPage = new WeakMap();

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

/** Default mock session row (control-ui-e2e.ts:409-423) with the key the switcher asks for. */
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
    updatedAt: Date.now(),
  };
}

/** sessions.list envelope (control-ui-e2e.ts:567-578) carrying exactly one row. */
function sessionsList(key) {
  return {
    count: 1,
    defaults: { contextTokens: null, model: "gpt-5.5", modelProvider: "openai" },
    path: "",
    sessions: [sessionRow(key)],
    ts: Date.now(),
  };
}

const scenario = {
  assistantName: "Pinkie",
  sessionKey: CHAT_SESSION,
  methodResponses: {
    "skills.status": {
      workspaceDir: "/mock/workspace",
      managedSkillsDir: "/mock/skills",
      skills: [],
    },
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
    // The switcher gives up silently when fetchStatus cannot read a boolean
    // `locked` (laolao-metre-lock.js:59-70 / :294-310), so this stays explicit.
    "pinkie.guard.metreStatus": { locked: false, required: false, unlocked: true },
    // resolveTargetSession asks for agentIdForMode(mode.id): metre → metre,
    // every other mode → main (laolao-mode-switcher.js:255 / :261-296).
    "sessions.list": {
      cases: [
        { match: { agentId: "metre" }, response: sessionsList(METRE_SESSION) },
        { match: { agentId: "main" }, response: sessionsList(CHAT_SESSION) },
        { match: {}, response: sessionsList(CHAT_SESSION) },
      ],
    },
  },
};

/** Every candidate of `selector` with its box; nothing is clicked here. */
async function readCandidates(page, selector) {
  return page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].map((node, index) => {
      const box = node.getBoundingClientRect();
      const layout = getComputedStyle(node);
      const painted = layout.display !== "none" && layout.visibility !== "hidden";
      return {
        index,
        label: node.getAttribute("aria-label"),
        text: (node.textContent ?? "").trim(),
        box: [
          Math.round(box.left),
          Math.round(box.top),
          Math.round(box.width),
          Math.round(box.height),
        ],
        inViewport:
          painted &&
          box.width > 0 &&
          box.height > 0 &&
          box.right > 0 &&
          box.bottom > 0 &&
          box.left < innerWidth &&
          box.top < innerHeight,
      };
    });
  }, selector);
}

function inViewportCandidate(candidates) {
  return candidates.find((candidate) => candidate.inViewport) ?? null;
}

/**
 * Opens the off-canvas nav drawer the way a user does: the topbar hamburger,
 * then the drawer class and its slide-in (k6-laser-pointer.mjs:40-56). True
 * when this call opened it.
 */
async function openNavDrawer(page) {
  const toggle = page.locator(NAV_DRAWER_TOGGLE).first();
  if (!(await toggle.isVisible().catch(() => false))) {
    return false;
  }
  if ((await toggle.getAttribute("aria-expanded")) === "true") {
    return false;
  }
  await toggle.click();
  await page.locator(NAV_DRAWER_OPEN).waitFor({ state: "attached", timeout: 10_000 });
  // Let the slide-in finish so the switcher is where it will be clicked.
  await page.waitForTimeout(400);
  return true;
}

/**
 * Puts the drawer back. The open drawer sits above the topbar toggle
 * (layout.mobile.css: nav z-index 70 over the topbar's 40), so the click goes
 * through the DOM, exactly like k6-laser-pointer.mjs:62-72. True when a drawer
 * was open and is closed now.
 */
async function closeNavDrawer(page) {
  if ((await page.locator(NAV_DRAWER_OPEN).count()) === 0) {
    return false;
  }
  await page.evaluate((selector) => {
    document.querySelector(selector)?.click();
  }, NAV_DRAWER_TOGGLE);
  await page.locator(NAV_DRAWER_OPEN).waitFor({ state: "detached", timeout: 10_000 });
  await page.waitForTimeout(400);
  return true;
}

/**
 * The real menu, never a hand-set attribute: the native switcher stands down
 * while the page still carries laolao-mode-switcher.js
 * (mode-switcher-boot.ts:79-103), so the pinkie bundle is driving.
 *
 * The click has to be a real pointer click, so the candidate inside the
 * viewport wins: at narrow widths the only switcher can sit in the off-canvas
 * sidebar (run 48528727626, 820-light: box [-306,18,292,38]), where Playwright
 * still reports it visible but cannot click it. The drawer is opened from the
 * topbar first and the candidates are read again. Returns the candidates read
 * last, the in-viewport one — null when the real click stays out of reach — and
 * whether this call opened the drawer; the caller decides if that is fatal.
 */
async function reachSwitcher(page) {
  await page.locator(MODE_SWITCHER).first().waitFor({ state: "attached", timeout: 30_000 });
  const before = await readCandidates(page, MODE_SWITCHER);
  console.log(`k6-party-entry mode switcher: ${JSON.stringify(before)}`);
  const direct = inViewportCandidate(before);
  if (direct) {
    return { candidates: before, target: direct, openedDrawer: false };
  }
  const openedDrawer = await openNavDrawer(page);
  console.log(`k6-party-entry nav drawer opened for the switcher: ${openedDrawer}`);
  if (!openedDrawer) {
    return { candidates: before, target: null, openedDrawer: false };
  }
  await page
    .waitForFunction(
      (selector) => {
        return [...document.querySelectorAll(selector)].some((node) => {
          const box = node.getBoundingClientRect();
          const layout = getComputedStyle(node);
          const painted = layout.display !== "none" && layout.visibility !== "hidden";
          return (
            painted &&
            box.width > 0 &&
            box.height > 0 &&
            box.right > 0 &&
            box.bottom > 0 &&
            box.left < innerWidth &&
            box.top < innerHeight
          );
        });
      },
      MODE_SWITCHER,
      { timeout: 10_000 },
    )
    .catch(() => {});
  const after = await readCandidates(page, MODE_SWITCHER);
  console.log(`k6-party-entry mode switcher after the drawer: ${JSON.stringify(after)}`);
  return { candidates: after, target: inViewportCandidate(after), openedDrawer };
}

/** A real pointer click on the in-viewport candidate; no candidate fails the run. */
async function clickInViewport(page, selector, what) {
  await page.locator(selector).first().waitFor({ state: "attached", timeout: 30_000 });
  const candidates = await readCandidates(page, selector);
  console.log(`k6-party-entry ${what}: ${JSON.stringify(candidates)}`);
  const target = inViewportCandidate(candidates);
  if (!target) {
    throw new Error(`no in-viewport ${what}: ${JSON.stringify(candidates)}`);
  }
  const locator = page.locator(selector).nth(target.index);
  await locator.waitFor({ state: "visible", timeout: 30_000 });
  await locator.click();
}

/** Switcher and option are both real pointer clicks; true when it opened the drawer. */
async function switchThroughMenu(page, mode) {
  const reach = await reachSwitcher(page);
  if (!reach.target) {
    throw new Error(`no in-viewport mode switcher: ${JSON.stringify(reach.candidates)}`);
  }
  const switcher = page.locator(MODE_SWITCHER).nth(reach.target.index);
  await switcher.waitFor({ state: "visible", timeout: 30_000 });
  await switcher.click();
  await clickInViewport(
    page,
    `.laolao-mode-menu__option[data-mode="${mode}"]`,
    `mode option ${mode}`,
  );
  return reach.openedDrawer;
}

/**
 * The final shot is the Chat state after the way back, so the entry has to be
 * on screen and uncovered: the mode transition cover can still be up when the
 * route and the attribute have already settled.
 */
async function waitForEntryOnScreen(page) {
  const covers = await page.evaluate(() => {
    return [...document.querySelectorAll(".laolao-mode-transition, .pk-metre-transition")].map(
      (cover) => cover.className,
    );
  });
  console.log(`k6-party-entry covers before the final shot: ${JSON.stringify(covers)}`);
  try {
    await page.waitForFunction(
      () => {
        const node = document.querySelector("#pinkie-party-entry");
        if (!node) {
          return false;
        }
        const box = node.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return Boolean(top && (top === node || node.contains(top)));
      },
      null,
      { timeout: 30_000 },
    );
  } catch (error) {
    const state = await page
      .evaluate(() => {
        const node = document.querySelector("#pinkie-party-entry");
        const box = node?.getBoundingClientRect();
        const top = box
          ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
          : null;
        return {
          entry: box
            ? [
                Math.round(box.left),
                Math.round(box.top),
                Math.round(box.width),
                Math.round(box.height),
              ]
            : null,
          top: top ? `${top.tagName}.${top.className}` : null,
          covers: [
            ...document.querySelectorAll(".laolao-mode-transition, .pk-metre-transition"),
          ].map((cover) => cover.className),
        };
      })
      .catch(() => null);
    throw new Error(`party entry never came on screen: ${JSON.stringify(state)}`, { cause: error });
  }
}
/** Route and presentation both have to settle; a timeout fails the run. */
async function waitForSessionAndMode(page, sessionKey, mode) {
  await page.waitForFunction(
    ([key, target]) =>
      new URLSearchParams(location.search).get("session") === key &&
      document.documentElement.getAttribute("data-laolao-mode") === target,
    [sessionKey, mode],
    { timeout: 30_000 },
  );
}

/** Pin the two live nodes and the document identity, so a full reload shows up later. */
async function installProbe(page) {
  const installed = await page.evaluate(() => {
    const party = document.querySelector("#pinkie-party-entry");
    const roundtable = document.querySelector("#pinkie-roundtable-entry");
    if (!party || !roundtable) {
      return false;
    }
    window["__k6PartyEntryProbe"] = {
      doc: document,
      timeOrigin: performance.timeOrigin,
      party,
      roundtable,
    };
    return true;
  });
  if (!installed) {
    throw new Error("mode round trip: no entries to pin before the switch");
  }
}

/** The document once Metre is up, measured against the pinned probe. */
async function readAfterMetre(page) {
  return page.evaluate(() => {
    const probe = window["__k6PartyEntryProbe"];
    return {
      sameDocument: Boolean(
        probe && probe.doc === document && probe.timeOrigin === performance.timeOrigin,
      ),
      partyConnected: probe ? probe.party.isConnected : null,
      roundtableConnected: probe ? probe.roundtable.isConnected : null,
      documentParty: document.querySelectorAll("#pinkie-party-entry").length,
      documentRoundtable: document.querySelectorAll("#pinkie-roundtable-entry").length,
      railParty: document.querySelectorAll(".chat-workspace-rail #pinkie-party-entry").length,
      railRoundtable: document.querySelectorAll(".chat-workspace-rail #pinkie-roundtable-entry")
        .length,
      rails: document.querySelectorAll(".chat-workspace-rail").length,
      session: new URLSearchParams(location.search).get("session"),
      mode: document.documentElement.getAttribute("data-laolao-mode"),
    };
  });
}

function assertDetached(state, width, theme) {
  const stage = `to-metre ${width}-${theme}`;
  if (!state.sameDocument) {
    throw new Error(`${stage}: the switch left the pinned document (probe lost)`);
  }
  if (state.partyConnected !== false || state.roundtableConnected !== false) {
    throw new Error(
      `${stage}: old entries still connected ${state.partyConnected}/${state.roundtableConnected}`,
    );
  }
  if (state.documentParty !== 0 || state.documentRoundtable !== 0) {
    throw new Error(
      `${stage}: entries left in the document ${state.documentParty}/${state.documentRoundtable}`,
    );
  }
  if (state.railParty !== 0 || state.railRoundtable !== 0) {
    throw new Error(
      `${stage}: entries left in the rail ${state.railParty}/${state.railRoundtable}`,
    );
  }
}

/** The document once Chat is back, measured against the pinned probe. */
async function readAfterReturn(page) {
  return page.evaluate(() => {
    const probe = window["__k6PartyEntryProbe"];
    const parties = document.querySelectorAll("#pinkie-party-entry");
    const roundtables = document.querySelectorAll("#pinkie-roundtable-entry");
    const party = parties[0] ?? null;
    const roundtable = roundtables[0] ?? null;
    return {
      sameDocument: Boolean(
        probe && probe.doc === document && probe.timeOrigin === performance.timeOrigin,
      ),
      partyCount: parties.length,
      roundtableCount: roundtables.length,
      freshParty: Boolean(party && probe && party !== probe.party),
      freshRoundtable: Boolean(roundtable && probe && roundtable !== probe.roundtable),
      sameParent: Boolean(party && roundtable && party.parentElement === roundtable.parentElement),
      partyFirst: Boolean(
        party &&
        roundtable &&
        (party.compareDocumentPosition(roundtable) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      ),
      session: new URLSearchParams(location.search).get("session"),
      mode: document.documentElement.getAttribute("data-laolao-mode"),
    };
  });
}

function assertReturned(state, width, theme) {
  const stage = `back-to-chat ${width}-${theme}`;
  if (!state.sameDocument) {
    throw new Error(`${stage}: the way back left the pinned document (probe lost)`);
  }
  if (state.partyCount !== 1 || state.roundtableCount !== 1) {
    throw new Error(
      `${stage}: expected one entry each, found ${state.partyCount}/${state.roundtableCount}`,
    );
  }
  if (!state.freshParty || !state.freshRoundtable) {
    throw new Error(
      `${stage}: entries are not new nodes ${state.freshParty}/${state.freshRoundtable}`,
    );
  }
  if (!state.sameParent || !state.partyFirst) {
    throw new Error(`${stage}: party is not before roundtable inside one parent`);
  }
}

await captureShots({
  name: "k6-party-entry",
  route: "chat",
  widths: [1440, 820],
  scenario,
  async prepare({ page }) {
    const diagnostics = [];
    diagnosticsByPage.set(page, diagnostics);
    page.on("pageerror", (error) => {
      diagnostics.push(`pageerror: ${error.message}`);
    });
    page.on("console", (message) => {
      if (message.type() === "error") {
        diagnostics.push(`console: ${message.text()}`);
      }
    });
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

    // Mode round trip through the real menu: Chat → Metre → Chat. The switcher
    // has to be reachable by a real pointer first; at 820 that means opening the
    // nav drawer from the topbar, and a drawer this leg opened is closed again
    // before the final shot.
    const diagnostics = diagnosticsByPage.get(page) ?? [];
    try {
      const reach = await reachSwitcher(page);
      let drawerOpened = reach.openedDrawer;
      if (!reach.target) {
        // A leg that cannot be clicked for real is a failed run, never a pass:
        // the candidate coordinates stay in the message so the reachability
        // can be read off a red run.
        throw new Error(
          `k6-party-entry ${width}-${theme}: real click out of reach for the mode switcher (drawer opened: ${drawerOpened}) candidates ${JSON.stringify(reach.candidates)}`,
        );
      }
      await installProbe(page);
      if (await switchThroughMenu(page, "metre")) {
        drawerOpened = true;
      }
      await waitForSessionAndMode(page, METRE_SESSION, "metre");
      const detached = await readAfterMetre(page);
      console.log(`k6-party-entry to-metre ${width}-${theme}: ${JSON.stringify(detached)}`);
      assertDetached(detached, width, theme);

      if (await switchThroughMenu(page, "chat")) {
        drawerOpened = true;
      }
      await waitForSessionAndMode(page, CHAT_SESSION, "chat");
      await page
        .locator("#pinkie-party-entry")
        .first()
        .waitFor({ state: "attached", timeout: 30_000 });
      await page
        .locator("#pinkie-roundtable-entry")
        .first()
        .waitFor({ state: "attached", timeout: 30_000 });
      if (drawerOpened) {
        const restored = await closeNavDrawer(page);
        console.log(`k6-party-entry ${width}-${theme}: nav drawer restored: ${restored}`);
      }
      await waitForEntryOnScreen(page);
      await waitForPartyImage(page);
      const returned = await readAfterReturn(page);
      console.log(`k6-party-entry back-to-chat ${width}-${theme}: ${JSON.stringify(returned)}`);
      assertReturned(returned, width, theme);
      const back = await readEntries(page);
      const legacyBack = await probeLegacyBlocked(page);
      console.log(
        `k6-party-entry mode-return ${width}-${theme}: ${JSON.stringify({ ...back, legacy: legacyBack })}`,
      );
      assertEntries(back, "mode-return", width, theme);
    } catch (error) {
      console.log(
        `k6-party-entry mode-roundtrip ${width}-${theme} failed at ${page.url()}: ${JSON.stringify(diagnostics)}`,
      );
      throw error;
    }

    if (diagnostics.length > 0) {
      console.log(
        `k6-party-entry ${width}-${theme}: page diagnostics ${JSON.stringify(diagnostics)}`,
      );
    }

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-party-entry: laolao-party-entry.js was never requested");
    } else {
      console.log(`k6-party-entry: blocked ${[...blocked].join(", ")}`);
    }
  },
});
