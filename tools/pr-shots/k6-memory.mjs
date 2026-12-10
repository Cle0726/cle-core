// K6 laolao-memory parity: the sidebar memory entry and the per-mode memory
// drawer (记忆匣), drawn by the native code (ui/src/components/memory-drawer.ts,
// app-sidebar.ts, ui/src/styles/memory.css).
//
// Blocked legacy injection (coordinator rule 12-07 17:32, every K6 migration):
//   laolao-memory.js
//   laolao-memory.css
// are answered with an empty 200 so the shot shows only what the native code
// draws. Install the block before the first navigation.
import { captureShots } from "./lib.mjs";

const BLOCKED = /\/laolao-memory\.(?:js|css)(?:\?|$)/;
const intercepted = new WeakMap();
const sessionKey = "agent:chat:main";

await captureShots({
  name: "k6-memory",
  route: "/chat",
  scenario: {
    assistantName: "Pinkie",
    sessionKey,
    models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
    methodResponses: {
      "pinkie.memory.list": {
        records: [
          {
            id: "m1",
            kind: "preference",
            key: "tone",
            text: "回答尽量简短，先给结论再给理由。",
            tags: ["语气"],
            pinned: true,
          },
          {
            id: "m2",
            kind: "fact",
            key: "city",
            text: "常驻上海，时间按东八区算。",
            tags: ["地点"],
          },
          {
            id: "m3",
            kind: "feedback",
            key: "tables",
            text: "整理数据时优先用表格，不要长段落。",
            tags: [],
          },
        ],
      },
    },
  },
  prepare: async ({ page }) => {
    const blocked = new Set();
    intercepted.set(page, blocked);
    await page.route(BLOCKED, (route) => {
      blocked.add(new URL(route.request().url()).pathname);
      const css = route.request().url().includes(".css");
      return route.fulfill({
        status: 200,
        contentType: css ? "text/css" : "text/javascript",
        body: "",
      });
    });
  },
  setup: async ({ page, width }) => {
    // The entry is native (app-sidebar.ts). In Pinkie's classic shell it is folded into the
    // footer's 更多工具 menu (classic-shell.css hides [data-laolao-footer-secondary] items), so
    // open it the way a user does: 更多工具 -> 长期记忆, which clicks the native entry.
    const entry = page
      .locator(".sidebar-footer-bar > .laolao-memory-entry[data-native-memory-entry]")
      .first();
    await entry.waitFor({ state: "attached", timeout: 30000 });
    if (width <= 1100) {
      const footer = page.locator(".sidebar-shell__footer").first();
      const box = await footer.boundingBox();
      if (!box || box.x < 0 || box.x + box.width <= 0) {
        const toggle = page
          .locator(
            '.topbar-nav-toggle:visible, button[aria-label="展开侧边栏"]:visible, [data-pinkie-sidebar-toggle]:visible',
          )
          .first();
        await toggle.click();
      }
    }
    if (await entry.isVisible()) {
      await entry.click();
    } else {
      await page.locator(".laolao-footer-more:visible").first().click();
      await page
        .locator('.laolao-footer-overflow__item[data-action="memory"]:visible')
        .first()
        .click();
    }
    await page.locator("openclaw-memory-drawer .laolao-memory-card").first().waitFor({
      timeout: 15000,
    });
    const blocked = [...intercepted.get(page)];
    if (
      !["js", "css"].every((ext) => blocked.some((path) => path.endsWith(`/laolao-memory.${ext}`)))
    ) {
      throw new Error(
        `Expected both legacy injection requests to be intercepted; got ${blocked.join(", ")}`,
      );
    }
    if (
      (await page.locator("body > openclaw-memory-drawer").count()) !== 1 ||
      (await page.evaluate(() => typeof window["__clekkMemoryUI"]?.open === "function"))
    ) {
      throw new Error("Expected one native drawer and no running legacy owner");
    }
  },
});
