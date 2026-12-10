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
// 重挂的第二条路径（离开 Metre 再回来）在这个 harness 里**没有验成**，不是通过：
// run 48478006740 实测——点 `.laolao-mode-menu__option[data-mode="metre"]` 之后 30s 内
// `data-laolao-mode` 始终不是 metre（lib.mjs:164-168 记着：pinkie 模式下 legacy 模式切换器会按
// session / 存储模式重算 data-laolao-mode，Metre 要通过 session 进）。这里不假装测过。
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-party-entry\.js(?:\?|$)/;
const blocked = new Set();

const COLLAPSED_RAIL = ".chat-workspace-rail--collapsed";
const EXPANDED_RAIL = ".chat-workspace-rail:not(.chat-workspace-rail--collapsed)";
const RAIL_TOGGLE = "button.chat-workspace-rail__collapse-toggle";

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

await captureShots({
  name: "k6-party-entry",
  route: "chat",
  widths: [1440, 820],
  scenario: { assistantName: "Pinkie", sessionKey: "agent:main:main" },
  async prepare({ page }) {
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

    // 离开 Metre 的重挂没有验成（见文件头），只把已量的部分说清楚，不当成通过。
    console.log(
      `k6-party-entry ${width}-${theme}: rail 重渲染后的重挂已量（initial / remount-expanded / remount）；离开 Metre 后的重挂未验证（harness 无法进入 Metre）`,
    );

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-party-entry: laolao-party-entry.js was never requested");
    } else {
      console.log(`k6-party-entry: blocked ${[...blocked].join(", ")}`);
    }
  },
});
