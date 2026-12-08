// Run with: node --import tsx tools/pr-shots/n11b-metre-outputs-preview.mjs --out <dir>
// N11b: metre-outputs / metre-preview wiring (stacked on #511). Metre mode, a
// finished turn whose tool result served a local dev server and wrote a file;
// the native preview chip row paints under the answer. 1440/820 x light/dark.
// The answer message carries no explicit id, so its DOM id is msg:<role>:<ts>:<idx>,
// the form lib/metre-preview matches. Legacy laolao-metre-outputs / laolao-metre-preview assets are intercepted
// (.js/.css answered 200 empty) so only the native path renders.
import { captureShots } from "./lib.mjs";

const now = Date.now();
const sessionKey = "agent:project:dashboard:current";
const scenario = {
  assistantName: "Pinkie",
  sessionKey,
  historyMessages: [
    {
      role: "user",
      content: [{ type: "text", text: "起一个本地预览服务，并写入 public/index.html。" }],
      timestamp: now - 5000,
    },
    {
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: "n11b-call-1",
          name: "write",
          arguments: { path: "public/index.html" },
        },
      ],
      timestamp: now - 4000,
    },
    {
      role: "toolResult",
      toolCallId: "n11b-call-1",
      content: [
        { type: "text", text: "Serving HTTP on 0.0.0.0 port 5173 (http://localhost:5173/)" },
      ],
      timestamp: now - 3000,
    },
    {
      role: "assistant",
      content: [{ type: "text", text: "服务已经起好了。" }],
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
  name: "n11b-metre-outputs-preview",
  route: "chat",
  scenario,
  async prepare({ page }) {
    await page.route(/\/laolao-metre-(outputs|preview)\.(js|css)(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: route.request().url().includes(".css") ? "text/css" : "text/javascript",
        body: "",
      }),
    );
  },
  async setup({ page }) {
    await page.getByText("服务已经起好了。", { exact: true }).waitFor({ timeout: 30_000 });
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
    });
    await page.locator(".pk-mprev-chip").first().waitFor({ timeout: 10_000 });
  },
});
