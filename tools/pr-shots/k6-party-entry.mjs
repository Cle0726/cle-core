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
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-party-entry\.js(?:\?|$)/;
const blocked = new Set();

// One report shape for the first mount and for the re-mount after leaving Metre.
const readReport = (page) =>
  page.evaluate(() => {
    const entries = document.querySelectorAll("#pinkie-party-entry");
    const node = entries[0];
    const img = node?.querySelector("img");
    const roundtable = document.getElementById("pinkie-roundtable-entry");
    return {
      mode: document.documentElement.getAttribute("data-laolao-mode"),
      count: entries.length,
      beforeRoundtable: Boolean(
        roundtable && roundtable.parentElement === node?.parentElement
          ? node.compareDocumentPosition(roundtable) & Node.DOCUMENT_POSITION_FOLLOWING
          : !roundtable,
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
    const link = page.locator(".chat-workspace-rail--collapsed > #pinkie-party-entry");
    await link.waitFor({ state: "visible", timeout: 30_000 });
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
    const report = await readReport(page);
    console.log(`k6-party-entry ${width}-${theme}: ${JSON.stringify(report)}`);
    if (report.count !== 1) {
      throw new Error(`expected one party entry, found ${report.count}`);
    }
    if (!report.beforeRoundtable) {
      throw new Error("party entry is not before the roundtable entry");
    }
    if (
      report.label !== "派对空间" ||
      report.aria !== "进入派对空间" ||
      report.title !== "进入碧琪的派对空间"
    ) {
      throw new Error(`unexpected entry text ${report.label} / ${report.aria} / ${report.title}`);
    }
    if (report.href !== "http://127.0.0.1:18889/") {
      throw new Error(`href is ${report.href}`);
    }
    if (!report.nativeStyle) {
      throw new Error("native party entry style was not injected");
    }
    if (!report.imgLoaded) {
      console.warn(`k6-party-entry: ${report.img} did not load`);
    }

    // 重挂（kreview2）：离开到 Metre 再回到原模式后，派对入口必须重新挂上——仍是 1 份、仍在圆桌之前、
    // 文案不变。找不到模式切换器 / 选项、或回来后入口不在，一律抛错，不把「量不到」变成跳过。
    const startMode = report.mode;
    const switcher = page.locator(".laolao-mode-switcher").first();
    if (!(await switcher.count())) {
      throw new Error("找不到 .laolao-mode-switcher，无法验证离开 Metre 后的重挂");
    }
    await switcher.click();
    const metreOption = page.locator('.laolao-mode-menu__option[data-mode="metre"]').first();
    await metreOption.waitFor({ state: "visible", timeout: 10_000 });
    await metreOption.click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-laolao-mode") === "metre",
      null,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(500);
    await page.locator(".laolao-mode-switcher").first().click();
    const backOption = page.locator(`.laolao-mode-menu__option[data-mode="${startMode}"]`).first();
    await backOption.waitFor({ state: "visible", timeout: 10_000 });
    await backOption.click();
    await page.waitForFunction(
      (mode) => document.documentElement.getAttribute("data-laolao-mode") === mode,
      startMode,
      { timeout: 30_000 },
    );
    await page
      .locator(".chat-workspace-rail--collapsed > #pinkie-party-entry")
      .waitFor({ state: "visible", timeout: 30_000 });
    const remount = await readReport(page);
    console.log(`k6-party-entry remount ${width}-${theme}: ${JSON.stringify(remount)}`);
    if (remount.count !== 1) {
      throw new Error(`after leaving Metre: expected one party entry, found ${remount.count}`);
    }
    if (!remount.beforeRoundtable) {
      throw new Error("after leaving Metre: party entry is not before the roundtable entry");
    }
    if (
      remount.label !== "派对空间" ||
      remount.aria !== "进入派对空间" ||
      remount.title !== "进入碧琪的派对空间" ||
      remount.href !== "http://127.0.0.1:18889/"
    ) {
      throw new Error(
        `after leaving Metre: unexpected entry ${remount.label} / ${remount.aria} / ${remount.title} / ${remount.href}`,
      );
    }
    if (!remount.nativeStyle) {
      throw new Error("after leaving Metre: native party entry style was not injected");
    }

    if (blocked.size === 0) {
      // Not fatal for the shot, but the evidence would be ambiguous: say so.
      console.warn("k6-party-entry: laolao-party-entry.js was never requested");
    } else {
      console.log(`k6-party-entry: blocked ${[...blocked].join(", ")}`);
    }
  },
});
