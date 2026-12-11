import path from "node:path";
import type { Page } from "playwright";

const fixtureId = "pr-shots-k83-clear-guard";

export async function captureQueueClearGuard(page: Page, out: string, name: string): Promise<void> {
  await page.evaluate(async (id) => {
    await customElements.whenDefined("metre-queue-strip");
    const host = document.createElement("section");
    host.id = id;
    host.dataset.clearCount = "0";
    host.style.cssText = "position:fixed;inset:auto 24px 24px;z-index:2147483647";
    const before = document.createElement("button");
    before.type = "button";
    before.className = "before";
    before.textContent = "Before fixture";
    const after = document.createElement("button");
    after.type = "button";
    after.className = "after";
    after.textContent = "After fixture";
    const strip = document.createElement("metre-queue-strip") as HTMLElement & {
      items: ReadonlyArray<{ id: string; text: string; kind?: string; sendState?: string }>;
      updateComplete: Promise<boolean>;
    };
    const protectedRows = Object.freeze([
      Object.freeze({ id: "mock-awaiting", text: "假数据：等待确认", sendState: "unconfirmed" }),
      Object.freeze({ id: "mock-steered", text: "假数据：正在交付", kind: "steered" }),
    ]);
    strip.items = protectedRows;
    // This detached-from-app component has only an isolated in-memory event observer.
    // It never calls the app store, a gateway, or localStorage.
    strip.addEventListener("metre-queue-clear", () => {
      host.dataset.clearCount = String(Number(host.dataset.clearCount) + 1);
      strip.items = protectedRows;
    });
    host.append(before, strip, after);
    document.body.append(host);
    await strip.updateComplete;
  }, fixtureId);

  const fixture = page.locator(`#${fixtureId}`);
  const strip = fixture.locator("metre-queue-strip");
  const toggle = strip.getByRole("button", { name: "展开", exact: true });
  const clear = strip.getByRole("button", { name: "全部清空", exact: true });
  const before = fixture.locator("button.before");
  const after = fixture.locator("button.after");
  const must = (check: boolean, description: string) => {
    if (!check) {
      throw new Error(`queue clear guard: ${description}`);
    }
  };

  try {
    await clear.waitFor({ state: "visible" });
    must(
      await clear.evaluate((el) => el instanceof HTMLButtonElement && el.disabled),
      "protected-only Clear is not natively disabled",
    );
    await before.focus();
    await page.keyboard.press("Tab");
    must(await toggle.evaluate((el) => el.matches(":focus")), "first Tab must reach the toggle");
    await page.keyboard.press("Tab");
    must(await after.evaluate((el) => el.matches(":focus")), "Tab must skip disabled Clear");
    await page.keyboard.press("Enter");
    must((await fixture.getAttribute("data-clear-count")) === "0", "protected-only emitted Clear");
    await strip.screenshot({ path: path.join(out, `${name}-clear-protected.png`) });

    await strip.evaluate(async (el) => {
      const queue = el as typeof el & {
        items: ReadonlyArray<{ id: string; text: string; sendState?: string }>;
        updateComplete: Promise<boolean>;
      };
      queue.items = [
        ...queue.items,
        { id: "mock-local", text: "假数据：可以取消", sendState: "failed" },
      ];
      await queue.updateComplete;
    });
    must(
      await clear.evaluate((el) => el instanceof HTMLButtonElement && !el.disabled),
      "mixed Clear is not enabled",
    );
    await before.focus();
    await page.keyboard.press("Tab");
    must(await toggle.evaluate((el) => el.matches(":focus")), "mixed first Tab missed the toggle");
    await page.keyboard.press("Tab");
    must(await clear.evaluate((el) => el.matches(":focus")), "mixed second Tab must reach Clear");
    await strip.screenshot({ path: path.join(out, `${name}-clear-mixed.png`) });
    await page.keyboard.press("Enter");
    await strip.evaluate(
      (el) => (el as typeof el & { updateComplete: Promise<boolean> }).updateComplete,
    );
    must(
      (await fixture.getAttribute("data-clear-count")) === "1",
      "mixed Enter must emit exactly once",
    );
    must(
      await clear.evaluate((el) => el instanceof HTMLButtonElement && el.disabled),
      "Clear stayed enabled after removing local row",
    );
    must(
      (await strip.locator(".count").textContent())?.trim() === "待发送 2",
      "protected rows changed",
    );
  } finally {
    await fixture.evaluate((el) => el.remove());
  }
}
