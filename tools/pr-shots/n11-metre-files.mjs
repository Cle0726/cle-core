// Run with: node --import tsx tools/pr-shots/n11-metre-files.mjs --out <dir>
// N11: metre-files wiring. The controller has no UI of its own; this shot checks
// the chat page still mounts at 1440/820 x light/dark while write-tool start and
// lifecycle end events flow through the pane (hold, then release).
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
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
    // Legacy injected assets must not leak into the native render: answer 200 empty.
    await page.route(/\/laolao-[^/]*\.(js|css)(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page, gateway }) {
    await page.getByText("已改好 src/a.ts。", { exact: true }).waitFor({ timeout: 30_000 });
    await gateway.emitGatewayEvent("agent", {
      runId: "n11-run",
      sessionKey,
      stream: "tool",
      data: { phase: "start", name: "write", args: { path: "src/a.ts" } },
    });
    await gateway.emitGatewayEvent("agent", {
      runId: "n11-run",
      sessionKey,
      stream: "lifecycle",
      data: { phase: "end" },
    });
    await page.getByText("已改好 src/a.ts。", { exact: true }).waitFor();
  },
});
