// Run with: node --import tsx tools/pr-shots/n11-metre-files.mjs --out <dir>
// N11: metre-files hold-while-writing. Only the legacy metre-files injection is
// stubbed; the legacy workbench stays and provides `__pinkieWorkbench.held`.
// Asserts: a write tool on another session does not lock; a write tool on the
// current session puts the read-only lock on the active workbench tab; lifecycle
// end removes it. The final frame is taken while a write tool holds the file, so
// the lock and the workbench notice bar are on screen.
import { captureShots } from "./lib.mjs";

const now = Date.now();
// Metre session key: the legacy mode switcher derives data-laolao-mode from
// the key on every render (popstate included), and the native controller
// only holds files in Metre.
const sessionKey = "agent:metre:dashboard:current";
const WORKBENCH = "__pinkieWorkbench";
const HELD_REASON = "Metre 正在改这个文件，这一轮结束后可以编辑";
const LOCK = `.pk-wb-tab.is-active .pk-wb-tab__readonly[title="${HELD_REASON}"]`;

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
    // Metre is not locked in this shot, so the lock injection does not force chat.
    "pinkie.guard.metreStatus": { locked: false, configured: false, lockedUntil: 0 },
    "pinkie.fs.status": { root: "/proj", agentId: "metre" },
    "pinkie.fs.list": { entries: [] },
    "pinkie.fs.read": {
      kind: "text",
      content: "export const a = 1;\n",
      eol: "\n",
      mtimeMs: now - 60_000,
      size: 20,
      readOnly: false,
    },
  },
};

await captureShots({
  name: "n11-metre-files",
  route: "chat",
  scenario,
  async prepare({ page }) {
    // Only this unit's legacy injection is stubbed (200 empty). Its <script> tag
    // stays in the HTML; the native side only yields to window.Pinkie.metreFiles.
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
    await page.waitForFunction((name) => Boolean(Reflect.get(window, name)), WORKBENCH, {
      timeout: 30_000,
    });
    const legacy = await page.evaluate(() => Boolean(window.Pinkie?.metreFiles));
    if (legacy) {
      throw new Error("legacy laolao-metre-files.js must be stubbed in this shot");
    }
    // The workbench reads the session from ?session=. replaceState fires no
    // event, so dispatch popstate like a real navigation: the mode switcher
    // re-renders from the agent:metre: key (data-laolao-mode="metre") and the
    // workbench's sync() runs switchSession(), which loads pinkie.fs.status.
    await page.evaluate(
      async ({ name, key }) => {
        const url = new URL(location.href);
        url.searchParams.set("session", key);
        history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
        window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
        await Reflect.get(window, name).show();
      },
      { name: WORKBENCH, key: sessionKey },
    );
    const ready = await page
      .waitForFunction(
        ({ name, key }) => {
          const state = Reflect.get(window, name)?.state;
          return Boolean(
            document.documentElement.dataset.laolaoMode === "metre" &&
            state?.visible &&
            state.key === key &&
            state.info?.root &&
            !state.info.error,
          );
        },
        { name: WORKBENCH, key: sessionKey },
        { timeout: 15_000 },
      )
      .then(
        () => true,
        () => false,
      );
    if (!ready) {
      const why = await page.evaluate((name) => {
        const state = Reflect.get(window, name)?.state;
        return JSON.stringify({
          mode: document.documentElement.dataset.laolaoMode,
          path: location.pathname,
          session: new URLSearchParams(location.search).get("session"),
          main: Boolean(document.querySelector("main.content.content--chat")),
          split: document.documentElement.matches(
            '[data-laolao-workspace-split="1"], [data-laolao-workspace-dock="1"], [data-laolao-browser-workspace="1"]',
          ),
          width: innerWidth,
          visible: state?.visible,
          key: state?.key,
          info: state?.info,
        });
      }, WORKBENCH);
      throw new Error(`workbench did not show: ${why}`);
    }
    await page.evaluate(
      (name) => Reflect.get(window, name).open("src/a.ts", { focus: false }),
      WORKBENCH,
    );
    await page.locator('.pk-wb-tab.is-active[data-path="src/a.ts"]').waitFor({ timeout: 15_000 });
    const lock = page.locator(LOCK);
    const emit = (stream, data, key = sessionKey) =>
      gateway.emitGatewayEvent("agent", { runId: "n11-run", sessionKey: key, stream, data });
    const write = { phase: "start", name: "write", args: { path: "/proj/src/a.ts" } };

    // A write tool on another session must not lock.
    await emit("tool", write, "agent:metre:dashboard:other");
    await page.waitForTimeout(500);
    if ((await lock.count()) !== 0) {
      throw new Error("other sessionKey must not lock the tab");
    }

    // Current session: lock appears, then disappears on lifecycle end.
    await emit("tool", write);
    await lock.first().waitFor({ timeout: 10_000 });
    await emit("lifecycle", { phase: "end" });
    await lock.first().waitFor({ state: "detached", timeout: 10_000 });

    // Final frame: held again, lock + notice bar visible.
    await emit("tool", { ...write, toolCallId: "n11-2" });
    await lock.first().waitFor({ timeout: 10_000 });
    await page.getByText(HELD_REASON).first().waitFor({ timeout: 10_000 });
  },
});
