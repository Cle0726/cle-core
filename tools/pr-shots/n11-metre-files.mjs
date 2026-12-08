// Run with: node --import tsx tools/pr-shots/n11-metre-files.mjs --out <dir>
// N11: metre-files wiring. The controller has no UI of its own; this shot checks
// the chat page still mounts at 1440/820 x light/dark while write-tool start and
// lifecycle end events flow through the pane (hold, then release). It asserts the
// workbench's active tab shows the read-only lock while a write tool runs in the
// current session, releases on lifecycle end, and never locks for another session.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const WORKBENCH = "__pinkieWorkbench";
const HELD_REASON = "Metre 正在改这个文件，这一轮结束后可以编辑";
const LOCK = `.pk-wb-tab--active .pk-wb-tab__readonly[title="${HELD_REASON}"], .pk-wb-tab[aria-selected="true"] .pk-wb-tab__readonly[title="${HELD_REASON}"]`;

const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "请改一下 src/a.ts。" }],
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "已改好 src/a.ts。" }],
      stopReason: "stop",
      timestamp: now - 2000,
    },
  ],
  methodResponses: {
    "pinkie.session.lineage": { children: {}, states: {}, away: {} },
    "pinkie.session.title.metadata": { rows: {} },
  },
};

await captureShots({
  name: "n11-metre-files",
  route: "chat",
  scenario,
  async prepare({ page }) {
    // Only the legacy metre-files injection must not leak into the native render
    // (answer 200 empty); the other injections stay, they provide the workbench.
    await page.route(/\/laolao-metre-files\.(js|css)(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page, gateway }) {
    await page.getByText("已改好 src/a.ts。", { exact: true }).waitFor({ timeout: 30_000 });
    // Open the file in the workbench so a tab is current.
    await page.waitForFunction((name) => Boolean(Reflect.get(window, name)), WORKBENCH, {
      timeout: 30_000,
    });
    await page.evaluate(async (name) => {
      const bench = Reflect.get(window, name);
      await bench.open("src/a.ts", { focus: false });
    }, WORKBENCH);
    const lock = page.locator(LOCK);
    const emit = (stream, data, key = sessionKey) =>
      gateway.emitGatewayEvent("agent", { runId: "n11-run", sessionKey: key, stream, data });

    // A write tool on another session must not lock.
    await emit(
      "tool",
      { phase: "start", name: "write", args: { path: "src/a.ts" } },
      "agent:project:dashboard:other",
    );
    await page.waitForTimeout(500);
    if ((await lock.count()) !== 0) {
      throw new Error("other sessionKey must not lock the tab");
    }

    // Current session: lock appears, then disappears on lifecycle end.
    await emit("tool", { phase: "start", name: "write", args: { path: "src/a.ts" } });
    await lock.first().waitFor({ timeout: 10_000 });
    await emit("lifecycle", { phase: "end" });
    await lock.first().waitFor({ state: "detached", timeout: 10_000 });
    await page.getByText("已改好 src/a.ts。", { exact: true }).waitFor();
  },
});
