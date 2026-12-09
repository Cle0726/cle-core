// The project skin folds manual compaction into the capacity ring. Its former
// toolbar button is an intentionally transparent positioning anchor, not a click target.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const blockLegacy = /\/laolao-context-compact\.(?:js|css)(?:\?|$)/;
for (const view of ["ring", "details", "confirm"]) {
  const percent = view === "ring" ? 32 : 84;
  await captureShots({
    name: `437-context-compact-${view}`,
    route: "/chat",
    scenario: {
      assistantName: "Pinkie",
      sessionKey,
      models: [{ provider: "openai", id: "gpt-5.5", name: "GPT-5.5" }],
      methodResponses: {
        "sessions.list": {
          ts: now,
          path: "",
          count: 1,
          defaults: { model: "gpt-5.5", modelProvider: "openai", contextTokens: 100000 },
          sessions: [
            {
              key: sessionKey,
              kind: "direct",
              displayName: "周末安排",
              updatedAt: now,
              model: "gpt-5.5",
              totalTokens: percent * 1000,
              totalTokensFresh: true,
              contextTokens: 100000,
            },
          ],
        },
      },
      historyMessages: [
        ...(view === "ring"
          ? [
              {
                role: "system",
                timestamp: now - 5000,
                __openclaw: { kind: "compaction", id: "previous" },
              },
            ]
          : []),
        {
          role: "user",
          content: [{ type: "text", text: "周六几点出门？" }],
          timestamp: now - 3000,
        },
        {
          role: "assistant",
          model: "gpt-5.5",
          provider: "openai",
          content: [{ type: "text", text: "九点出门，十点在南门集合。" }],
          stopReason: "stop",
          timestamp: now - 2000,
        },
      ],
    },
    prepare: async ({ page }) => {
      await page.route(blockLegacy, (route) =>
        route.fulfill({
          status: 200,
          contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
          body: "",
        }),
      );
    },
    setup: async ({ page }) => {
      const ring = page.locator(".agent-chat__composer-meta .laolao-context-viewer");
      const anchor = page.locator(".agent-chat__composer-actions .laolao-context-compact-btn");
      await anchor.waitFor({ state: "attached" });
      if (
        (await anchor.getAttribute("aria-label")) !== "手动整理上下文" ||
        (await anchor.getAttribute("title")) !== null
      ) {
        throw new Error(
          "The manual action must keep its accessible label without duplicating it as a tooltip",
        );
      }
      if (view === "ring") {
        const divider = page
          .locator(".chat-divider")
          .filter({ has: page.getByText("已整理", { exact: true }) });
        await divider
          .locator('.chat-divider__rule[aria-label="已整理"]')
          .waitFor({ state: "visible" });
      }
      if (view === "confirm") {
        // Project mode normally goes straight through the ring action. Exercise the
        // actual native dialog's separate anchor without changing the skin or its CSS.
        await anchor.evaluate((button) => button.click());
        const dialog = page.getByRole("dialog", { name: "手动整理上下文" });
        await dialog.getByRole("button", { name: "取消", exact: true }).waitFor();
        await dialog.getByRole("button", { name: "开始整理", exact: true }).waitFor();
        if (
          ((await dialog.textContent()) ?? "").replace(/\s+/gu, "") !== "整理上下文取消开始整理"
        ) {
          throw new Error("Confirmation contains copy beyond its title and two actions");
        }
        await page.mouse.move(0, 0);
        return;
      }
      const summary = ring.locator("summary");
      await summary.click();
      const panel = page.locator(".laolao-context-viewer__popover.is-floating");
      const action = panel.locator(".laolao-context-viewer__compact");
      await action.waitFor({ state: "visible" });
      await ring
        .locator(".laolao-context-viewer__percent")
        .filter({ hasText: `${percent}%` })
        .waitFor();
      if (!(await action.isEnabled())) {
        throw new Error("Manual compact action is not usable");
      }
      if (view === "details") {
        await action.click({ trial: true });
        if (
          !(await panel.evaluate((element) => {
            const r = element.getBoundingClientRect();
            return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
          }))
        ) {
          throw new Error("Context panel exceeds the viewport");
        }
      } else {
        await summary.click();
        await panel.waitFor({ state: "hidden" });
      }
      await page.mouse.move(0, 0);
    },
  });
}
