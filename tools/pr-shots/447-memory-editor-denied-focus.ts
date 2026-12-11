import assert from "node:assert/strict";
import type { BrowserContext, Locator, Page } from "playwright";

export const DENIED_FOCUS_ITEM_ID = "mem-2";
export const DENIED_FOCUS_DRAFT = "CI-only rejected memory draft";
const deniedReply = {
  ok: false,
  error: { code: "unavailable", message: "CI-only synthetic memory save rejected" },
} as const;

type FixtureRow = Readonly<{ id: string; text: string }>;
type Counters = { lists: number; deniedEdits: number; rejectedUnexpected: number };

export function createDeniedFocusMemoryFixture<Row extends FixtureRow>(
  sessionKey: string,
  seed: readonly Row[],
) {
  const rows = Object.freeze(seed.map((row) => Object.freeze({ ...row })));
  const target = rows.find((row) => row.id === DENIED_FOCUS_ITEM_ID);
  assert.ok(target, "denied focus fixture must contain the expected synthetic item");
  const baseline = JSON.stringify(rows);
  const counters: Counters = { lists: 0, deniedEdits: 0, rejectedUnexpected: 0 };

  return {
    reply(raw: unknown) {
      const params =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      if (params.sessionKey === sessionKey && params.action === "list") {
        counters.lists++;
        return { ok: true, payload: { ok: true, items: rows } } as const;
      }
      if (
        params.sessionKey === sessionKey &&
        params.action === "edit" &&
        params.id === DENIED_FOCUS_ITEM_ID &&
        params.text === DENIED_FOCUS_DRAFT
      ) {
        counters.deniedEdits++;
        return deniedReply;
      }
      counters.rejectedUnexpected++;
      return deniedReply;
    },
    summary() {
      return { ...counters, unchanged: JSON.stringify(rows) === baseline };
    },
  };
}

type Receipt = ReturnType<ReturnType<typeof createDeniedFocusMemoryFixture>["summary"]>;

export function assertDeniedFocusFixtureReceipts(receipts: readonly Receipt[]): void {
  assert.ok(receipts.length > 0, "no isolated fixture connection handled the scenario");
  assert.ok(
    receipts.some((receipt) => receipt.lists > 0),
    "fixture list was not read",
  );
  assert.equal(
    receipts.reduce((count, receipt) => count + receipt.deniedEdits, 0),
    1,
  );
  assert.ok(receipts.every((receipt) => receipt.rejectedUnexpected === 0 && receipt.unchanged));
}

export async function isolateDeniedFocusContext(
  context: BrowserContext,
  origin: string,
): Promise<void> {
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin) {
      await route.continue();
    } else {
      await route.abort("blockedbyclient");
    }
  });
  const socketOrigin = origin.replace(/^http:/, "ws:");
  await context.routeWebSocket("**", async (socket) => {
    const url = new URL(socket.url());
    if (url.origin === socketOrigin && (url.pathname === "/" || url.pathname === "/ws")) {
      socket.connectToServer();
    } else {
      await socket.close({ code: 1008, reason: "CI fixture is loopback only" });
    }
  });
}

export async function assertDeniedMemoryKeyboardFocus(
  page: Page,
  overlay: Locator,
  originalText: string,
): Promise<void> {
  const editor = overlay.locator("metre-memory-editor");
  const selector = '[data-memory-edit-trigger="mem-2"]';
  const trigger = editor.locator(selector);
  const original = editor.getByText(originalText, { exact: true });
  await original.waitFor({ state: "visible" });
  await trigger.waitFor({ state: "visible" });
  await trigger.click();

  const input = editor.locator("input.edit-input");
  await input.waitFor({ state: "visible" });
  // The inline input precedes this row's already-focused Edit button.
  // No locator.focus(), forced click, or focus repair from the fixture.
  await page.keyboard.press("Shift+Tab");
  assert.ok(
    await input.evaluate((node) => (node.getRootNode() as ShadowRoot).activeElement === node),
    "Shift+Tab did not reach the newly visible input",
  );
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.type(DENIED_FOCUS_DRAFT);
  assert.equal(await input.inputValue(), DENIED_FOCUS_DRAFT);
  await page.keyboard.press("Enter");

  const alert = overlay.getByRole("alert");
  await alert.waitFor({ state: "visible" });
  assert.equal((await alert.textContent())?.trim(), "保存记忆失败");
  await input.waitFor({ state: "detached" });
  await original.waitFor({ state: "visible" });
  assert.ok(
    await trigger.evaluate((node) => (node.getRootNode() as ShadowRoot).activeElement === node),
    "denied save did not return focus to the same memory row's Edit button",
  );
}
