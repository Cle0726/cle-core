import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

// Deterministic fixture only -- no gateway, no accounts, no credentials.
// <metre-sidebar-panel> never mounts in the scenario-mode (?scenario=) fixture
// path (that path renders its own separate markup, see metre-app-scenario.ts's
// header), so this script serves the real index.html (for same-origin module
// resolution), removes the page's own <metre-app> mount (which would otherwise
// attempt a live gateway connection), and injects the panel directly inside a
// throwaway three-column wrapper that stands in for <metre-live-layout>'s
// sidebar/stage/workbench slots -- purely for screenshot framing, no new
// product markup or styling.
const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex < 0 ? "pr-shots" : process.argv[outIndex + 1]);
await mkdir(out, { recursive: true });
const server = await createServer({
  root: resolve("apps/metre-web"),
  configFile: resolve("apps/metre-web/vite.config.ts"),
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("No server address");
  }
  const base = `http://127.0.0.1:${address.port}/metre/`;
  browser = await chromium.launch({ headless: true });

  for (const theme of ["day", "night"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    await page.goto(base);
    await page.evaluate((themeValue) => {
      document.documentElement.setAttribute(
        "data-theme",
        themeValue === "night" ? "dark" : "light",
      );
      // Remove the page's own live <metre-app> mount -- it would otherwise
      // try to boot a gateway connection; this screenshot only needs the
      // sidebar component itself.
      document.querySelector("metre-app")?.remove();
    }, theme);
    await page.addScriptTag({
      type: "module",
      url: `${base}src/components/sidebar/metre-sidebar-panel.ts`,
    });
    await page.evaluate(() => {
      const now = 1000;
      const roots = [
        {
          session: {
            key: "agent:a:main",
            label: "外接会话：重构鉴权模块",
            updatedAt: now,
            hasActiveRun: true,
            modelProvider: "external-engine",
          },
          children: [],
          depth: 0,
        },
        {
          session: { key: "agent:b:main", label: "会话 B：等待审批", updatedAt: now - 10 },
          children: [],
          depth: 0,
        },
        {
          session: { key: "agent:c:main", label: "会话 C：已归档旧对话", updatedAt: now - 20 },
          children: [],
          depth: 0,
        },
        {
          session: { key: "agent:d:main", label: "会话 D：未读更新", updatedAt: now - 30 },
          children: [],
          depth: 0,
        },
      ];
      const metaByKey = new Map([
        ["agent:a:main", { pinned: true }],
        ["agent:c:main", { archived: true }],
      ]);

      // Throwaway three-column wrapper, standing in for
      // <metre-live-layout>'s sidebar/stage/workbench slots purely as
      // screenshot framing -- not new product markup.
      const wrapper = document.createElement("div");
      wrapper.id = "pk-shot-wrapper";
      wrapper.style.display = "flex";
      wrapper.style.width = "1440px";
      wrapper.style.height = "900px";
      wrapper.style.background = "var(--metre-surface)";

      const panel = document.createElement("metre-sidebar-panel");
      panel.roots = roots;
      panel.metaByKey = metaByKey;
      panel.selectedKey = "agent:b:main";
      panel.filter = "all";
      panel.lastErrorByKey = new Map([["agent:b:main", "操作失败，请检查网络"]]);
      panel.style.width = "280px";
      panel.style.flex = "0 0 280px";
      panel.style.height = "100%";

      const stage = document.createElement("div");
      stage.style.flex = "1 1 auto";
      stage.style.background = "var(--metre-surface)";
      const workbench = document.createElement("div");
      workbench.style.flex = "0 0 320px";
      workbench.style.background = "var(--metre-sidebar)";

      wrapper.append(panel, stage, workbench);
      document.body.style.margin = "0";
      document.body.appendChild(wrapper);
      window.pkSidebarPanel = panel;
    });
    const wrapper = page.locator("#pk-shot-wrapper");
    await wrapper.waitFor();
    await page.locator("metre-sidebar-panel .panel").waitFor();
    await wrapper.screenshot({ path: resolve(out, `426-sidebar-${theme}.png`) });

    // Right-click a row to show the context menu, then capture it alongside the filter.
    await page.evaluate(() => {
      const button = window.pkSidebarPanel.shadowRoot.querySelector(
        '.row-main[data-key="agent:b:main"]',
      );
      const rect = button.getBoundingClientRect();
      button.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          composed: true,
          clientX: rect.right + 8,
          clientY: rect.top,
        }),
      );
    });
    await page.waitForFunction(
      () => window.pkSidebarPanel.shadowRoot.querySelector(".context-menu") !== null,
    );
    await wrapper.screenshot({ path: resolve(out, `426-sidebar-context-menu-${theme}.png`) });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
